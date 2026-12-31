struct Clipboard {
    explicit Clipboard(HWND owner) {
        if (!OpenClipboard(owner)) throw std::runtime_error("Clipboard is busy");
    }
    ~Clipboard() { CloseClipboard(); }

    Json read() {
        auto handle = GetClipboardData(CF_UNICODETEXT);
        if (!handle) return ok();
        auto text = static_cast<const wchar_t*>(GlobalLock(handle));
        if (!text) throw std::runtime_error("No text");
        struct Unlock { HANDLE h; ~Unlock() { GlobalUnlock(h); } } unlock{handle};
        size_t limit = GlobalSize(handle) / sizeof(wchar_t);
        size_t count = wcsnlen(text, limit);
        if (count == limit || count > CAP_TEXT_LIMIT)
            return error("too_large", "Clipboard text exceeds 1 MiB.");
        auto value = utf8(std::wstring_view(text, count));
        if (value.size() > CAP_TEXT_LIMIT) return error("too_large", "Clipboard text exceeds 1 MiB.");
        return ok(value);
    }

    Json write(const std::wstring& text) {
        size_t size = (text.size() + 1) * sizeof(wchar_t);
        HGLOBAL block = GlobalAlloc(GMEM_MOVEABLE, size);
        if (!block) throw std::bad_alloc();
        void* dest = GlobalLock(block);
        if (dest) {
            memcpy(dest, text.c_str(), size);
            GlobalUnlock(block);
            if (EmptyClipboard() && SetClipboardData(CF_UNICODETEXT, block)) return ok();
        }
        GlobalFree(block);
        return error("clipboard", "Could not copy text.");
    }
};

constexpr int acceptId = 101;

HRESULT CALLBACK alert_event(HWND panel, UINT event, WPARAM, LPARAM, LONG_PTR data) {
    auto* window = reinterpret_cast<Window*>(data);
    if (event == TDN_CREATED) window->messagePanel = panel;
    if (event == TDN_DESTROYED) window->messagePanel = nullptr;
    return S_OK;
}

void Window::alert(const Json& op, const Json& request) {
    bool confirm = op.at("method") == "cap.dialog.confirm";
    auto label = menu_text(op.at("accept"));
    auto title = wide(op.at("key").get<std::string>());
    auto text = wide(op.at("text").get<std::string>());
    auto name = wide(app.metadata.at("name").get<std::string>());
    TASKDIALOG_BUTTON button{acceptId, label.c_str()};
    TASKDIALOGCONFIG config{};
    config.cbSize = sizeof config;
    config.hwndParent = hwnd;
    config.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW;
    config.pszWindowTitle = name.c_str();
    config.pszMainInstruction = title.c_str();
    config.pszContent = text.c_str();
    config.cButtons = 1;
    config.pButtons = &button;
    config.nDefaultButton = acceptId;
    if (confirm) config.dwCommonButtons = TDCBF_CANCEL_BUTTON;
    config.pfCallback = alert_event;
    config.lpCallbackData = reinterpret_cast<LONG_PTR>(this);
    int result = 0;
    auto current = generation;
    check(TaskDialogIndirect(&config, &result, nullptr, nullptr), "Opening message panel");
    if (current == generation) respond(request, (confirm ? ok(result == acceptId) : ok()).dump());
}

// A shell dialog runs a modal loop. Keep it on its own STA so the WebView2
// thread can still deliver replies, including "busy" for a second request.
struct Picker {
    ComPtr<IFileDialog> panel;
    std::atomic<bool>& cancel;
    static inline thread_local Picker* active = nullptr;

    static void CALLBACK tick(HWND, UINT, UINT_PTR, DWORD) {
        // The shell pumps messages while it initializes. Calling Close in
        // that loop can return success before Show is ready to unwind.
        // Post the same command as the Cancel button once the dialog exists.
        if (!active || !active->cancel.load()) return;
        EnumThreadWindows(GetCurrentThreadId(), [](HWND dialog, LPARAM) -> BOOL {
            if (!IsWindowVisible(dialog) || !IsWindowEnabled(dialog) ||
                GetClassWord(dialog, GCW_ATOM) != 32770) return TRUE;
            HWND button = GetDlgItem(dialog, IDCANCEL);
            if (button) PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(IDCANCEL, BN_CLICKED),
                                     reinterpret_cast<LPARAM>(button));
            else PostMessageW(dialog, WM_CLOSE, 0, 0);
            return FALSE;
        }, 0);
    }

    Path show(HWND owner, bool save, const std::string& name) {
        check(CoCreateInstance(save ? CLSID_FileSaveDialog : CLSID_FileOpenDialog, nullptr,
              CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&panel)), "Creating file panel");
        FILEOPENDIALOGOPTIONS options{};
        check(panel->GetOptions(&options), "Reading panel options");
        check(panel->SetOptions(options | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR |
            FOS_DONTADDTORECENT | FOS_NODEREFERENCELINKS |
            (save ? FOS_OVERWRITEPROMPT : FOS_FILEMUSTEXIST)), "Setting panel options");
        if (save) check(panel->SetFileName(wide(name).c_str()), "Suggested name");
        if (cancel) return {};
        UINT_PTR timer = SetTimer(nullptr, 0, 50, tick);
        if (!timer) throw std::runtime_error("Cannot schedule picker cancellation");
        active = this;
        HRESULT status = panel->Show(owner);
        active = nullptr;
        KillTimer(nullptr, timer);
        if (status == HRESULT_FROM_WIN32(ERROR_CANCELLED) || cancel) return {};
        check(status, "Opening file panel");
        ComPtr<IShellItem> item;
        check(panel->GetResult(&item), "Selected file");
        Text selected;
        check(item->GetDisplayName(SIGDN_FILESYSPATH, &selected.value), "Selected path");
        return selected.value;
    }
};

void Window::choose(const Json& op, const Json& request) {
    bool save = op.at("method") == "cap.dialog.saveText";
    Path path;
#if CAP_TEST
    if (testFile) {
        testFile = false;
        path = Path(env(L"CAP_TEST_DIR")) / L"document.txt";
    }
#endif
    cancelPicker = false;
    picker = std::thread([this, owner = hwnd, current = generation, path, request, save, importing = op.at("method") == "cap.dialog.importFile",
                          name = op.at("key").get<std::string>(), text = op.at("text").get<std::string>()]() mutable {
        Json result = error("dialog", "Could not open the dialog.");
        if (path.empty() && SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) {
            try {
                path = Picker{{}, cancelPicker}.show(owner, save, name);
                if (path.empty()) result = save ? ok(false) : ok();
            } catch (const std::exception& e) { fprintf(stderr, "Capillary: %s\n", e.what()); }
            CoUninitialize();
        }
        std::string selected;
        if (!path.empty()) {
            try {
                if (importing) {
                    selected = Json::array({path.u8string()}).dump();
                    result = ok(true);
                } else if (save) {
                    write_text(path, text);
                    result = ok(true);
                } else {
                    result = ok({{"name", path.filename().u8string()}, {"text", read_text(path)}});
                }
            } catch (...) {
                result = save ? error("write", "Could not save the selected file.")
                              : error("read", "Choose a UTF-8 text file up to 1 MiB.");
            }
        }
        app.post([this, request, current, selected = std::move(selected), result = result.dump()] {
            picker.join();
            dialog = false;
            if (app.quitting) app.quit();
            else if (generation == current) {
                if (!selected.empty()) {
#if CAP_DESKTOP
                    if (!send_activation(app, this, "import", selected)) {
                        respond(request, error("busy", "Import queue full.").dump());
                        return;
                    }
#else
                    app.send(this, CAP_ACTIVATED, "import", selected);
#endif
                }
                respond(request, result);
            }
        });
    });
}

void Window::native(const Json& op, const Json& request) {
    const auto method = op.at("method").get<std::string>();
    Json result = ok();
    if (method == "cap.window.title") SetWindowTextW(hwnd, wide(op.at("text").get<std::string>()).c_str());
#if CAP_DESKTOP
    else if (method == "cap.notifications.show") result = desktop_notify(app, op);
#endif
#if CAP_PRESENCE
    else if (method == "cap.presence.available" || method == "cap.presence.verify") {
        app.presence.start(app.events, hwnd, method == "cap.presence.verify", op.at("text").get<std::string>(),
            [this, current = generation, request](bool accepted) {
                if (!app.quitting && hwnd && current == generation) respond(request, ok(accepted).dump());
            });
        return;
    }
#endif
    else if (method == "cap.updates.check" && app.metadata.contains("installerUrl")) {
        const auto url = wide(app.metadata.at("installerUrl").get<std::string>());
        if (url.find(L"https://") != 0 ||
            reinterpret_cast<INT_PTR>(ShellExecuteW(hwnd, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL)) <= 32)
            result = error("updates", "Could not open the update page.");
    }
    else if (method == "cap.window.minimize") ShowWindow(hwnd, SW_MINIMIZE);
    else if (method == "cap.window.zoom") ShowWindow(hwnd, IsZoomed(hwnd) ? SW_RESTORE : SW_MAXIMIZE);
    else if (method == "cap.window.close") {
        respond(request, result.dump());
        PostMessageW(hwnd, WM_CLOSE, 0, 0);
        return;
    } else if (method == "cap.clipboard.read" || method == "cap.clipboard.write") {
#if CAP_TEST
        if (method == "cap.clipboard.read") result = ok(app.clipboard);
        else app.clipboard = op.at("text").get<std::string>();
#else
        try {
            Clipboard board(hwnd);
            result = method == "cap.clipboard.read" ? board.read() : board.write(wide(op.at("text").get<std::string>()));
        } catch (...) { result = error("clipboard", "Clipboard unavailable."); }
#endif
    } else if (method.find("cap.dialog.") == 0) {
        // Enter the native modal loop from a posted task, never inside a
        // WebView2 callback. Other windows and the Blood worker stay live.
        if (dialog) result = error("busy", "Finish the current dialog first.");
        else {
            dialog = true;
            try {
                if (method == "cap.dialog.confirm" || method == "cap.dialog.message") alert(op, request);
                else { choose(op, request); return; }
                dialog = false;
                return;
            } catch (...) {
                messagePanel = nullptr;
                dialog = false;
                result = error("dialog", "Could not open the dialog.");
            }
        }
    } else result = error("forbidden", "Unsupported operation.");
    respond(request, result.dump());
}
