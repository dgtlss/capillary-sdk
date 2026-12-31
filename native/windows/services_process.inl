struct Pipe {
    Handle reader, writer;
    explicit Pipe(bool input) {
        SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
        HANDLE r, w;
        if (!CreatePipe(&r, &w, &security, 0)) fail("Create helper pipe");
        reader.reset(r);
        writer.reset(w);
        if (!SetHandleInformation(input ? w : r, HANDLE_FLAG_INHERIT, 0)) fail("Set pipe inheritance");
    }
};

static Json run_helper(const Json& names, const Json& args) {
    auto name = args.at("name").get<std::string>();
    require(allowed(names, name));
    auto filename = wide(name);
    check_name(filename);
    if (filename.size() < 4 || _wcsicmp(filename.c_str() + filename.size() - 4, L".exe"))
        filename += L".exe";
    std::wstring module(32768, 0);
    DWORD size = GetModuleFileNameW(nullptr, module.data(), static_cast<DWORD>(module.size()));
    if (!size || size >= module.size()) fail("Locate application");
    module.resize(size);
    Path app(module), path = app.parent_path() / filename;
    auto dir = open_directory(app.parent_path().native());
    auto helper = child(dir.get(), filename, GENERIC_READ, FILE_OPEN);
    single_link(helper.get());
    require(!std::filesystem::equivalent(app, path));
    auto input = args.at("input").dump();
    if (input.size() > CAP_TEXT_LIMIT) throw std::invalid_argument("Helper input too large");

    // Start suspended to put the entire process tree in a kill-on-close job
    // before any helper code runs. Only the three stdio handles are inherited.
    Handle job(CreateJobObjectW(nullptr, nullptr));
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job || !SetInformationJobObject(job.get(), JobObjectExtendedLimitInformation, &limits, sizeof limits))
        fail("Create helper job");
    Pipe in(true), out(false);
    SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
    Handle sink(CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &security,
                            OPEN_EXISTING, 0, nullptr));
    if (sink.get() == INVALID_HANDLE_VALUE) { sink.release(); fail("Open helper stderr"); }
    SIZE_T bytes = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &bytes);
    std::vector<BYTE> buffer(bytes);
    auto list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(buffer.data());
    if (!InitializeProcThreadAttributeList(list, 1, 0, &bytes)) fail("Initialize handle list");
    std::unique_ptr<std::remove_pointer_t<LPPROC_THREAD_ATTRIBUTE_LIST>, decltype(&DeleteProcThreadAttributeList)>
        attributes(list, DeleteProcThreadAttributeList);
    HANDLE handles[] = {in.reader.get(), out.writer.get(), sink.get()};
    if (!UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, handles, sizeof handles,
                                   nullptr, nullptr)) fail("Set helper handle list");
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof startup;
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = handles[0];
    startup.StartupInfo.hStdOutput = handles[1];
    startup.StartupInfo.hStdError = handles[2];
    startup.lpAttributeList = list;
    PROCESS_INFORMATION info{};
    auto command = L"\"" + path.native() + L"\"";
    if (!CreateProcessW(path.c_str(), command.data(), nullptr, nullptr, TRUE,
            CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT, nullptr,
            app.parent_path().c_str(), &startup.StartupInfo, &info)) fail("Launch helper");
    Handle process(info.hProcess), thread(info.hThread);
    if (!AssignProcessToJobObject(job.get(), process.get())) {
        TerminateProcess(process.get(), 1);
        fail("Assign helper to job");
    }
    in.reader.reset();
    out.writer.reset();
    if (ResumeThread(thread.get()) == DWORD(-1)) fail("Resume helper");
    // A helper may fill stdout before reading stdin. Drain it concurrently,
    // and kill the job before joining a writer blocked on an unread pipe.
    bool sent = false;
    std::thread writer([&] {
        DWORD count = 0;
        sent = WriteFile(in.writer.get(), input.data(), static_cast<DWORD>(input.size()), &count, nullptr)
            && count == input.size();
        in.writer.reset();
    });
    std::string output;
    try {
        auto deadline = GetTickCount64() + 5000;
        bool closed = false;
        for (;;) {
            if (GetTickCount64() >= deadline) throw std::runtime_error("Helper timed out");
            DWORD available = 0;
            if (!closed && !PeekNamedPipe(out.reader.get(), nullptr, 0, nullptr, &available, nullptr)) {
                if (GetLastError() != ERROR_BROKEN_PIPE) fail("Inspect helper output");
                closed = true;
            }
            if (!available) {
                DWORD state = WaitForSingleObject(process.get(), 10);
                if (state == WAIT_FAILED) fail("Wait for helper");
                if (state == WAIT_OBJECT_0 && closed) break;
                if (state == WAIT_OBJECT_0) Sleep(1);
                continue;
            }
            if (available > CAP_TEXT_LIMIT - output.size()) throw std::length_error("Helper output too large");
            auto offset = output.size();
            output.resize(offset + available);
            DWORD count = 0;
            if (!ReadFile(out.reader.get(), output.data() + offset, available, &count, nullptr))
                fail("Read helper output");
            output.resize(offset + count);
        }
    } catch (...) {
        job.reset();
        writer.join();
        throw;
    }
    job.reset();
    writer.join();
    DWORD status = 0;
    if (!sent || !GetExitCodeProcess(process.get(), &status) || status || output.find('\0') != output.npos)
        throw std::runtime_error("Helper failed");
    return Json::parse(output);
}
