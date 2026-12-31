// Pass the exact authorized host to WinHttpConnect. Never pass the original
// URL to a second parser or allow an automatic redirect to choose a new host.
static Json request(const Json& hosts, const Json& args) {
    auto method = args.at("method").get<std::string>();
    if ((method != "GET" && method != "POST") || (method != "POST" && args.contains("body")))
        throw std::invalid_argument("Invalid HTTP method");
    auto body = args.value("body", std::string());
    auto url = args.at("url").get<std::string>();
    require(body.size() <= CAP_TEXT_LIMIT && url.size() <= 8192 && url.size() > 8);
    for (unsigned char c : url) require(c > 32 && c != 127 && c != '\\');
    auto start = url.find_first_of("/?#", 8);
    std::string origin = url.substr(0, start);
    for (char& c : origin) if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
    require(origin.compare(0, 8, "https://") == 0);
    auto colon = origin.find(':', 8);
    std::string host = origin.substr(8, colon - 8);
    require(host.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789.-") == host.npos &&
            allowed(hosts, host));
    INTERNET_PORT port = INTERNET_DEFAULT_HTTPS_PORT;
    if (colon != origin.npos) {
        auto digits = origin.substr(colon + 1);
        require(!digits.empty() && digits.size() <= 5 && digits.find_first_not_of("0123456789") == digits.npos);
        auto number = std::stoul(digits);
        require(number > 0 && number <= 65535);
        port = static_cast<INTERNET_PORT>(number);
    }
    auto path = start == url.npos ? std::string() : url.substr(start);
    path = path.substr(0, path.find('#'));
    if (path.empty() || path.front() != '/') path.insert(0, "/");

    using Http = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;
    Http session(WinHttpOpen(L"Capillary/1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
        WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0), WinHttpCloseHandle);
    if (!session || !WinHttpSetTimeouts(session.get(), 5000, 5000, 5000, 5000)) fail("Open HTTP session");
    Http connection(WinHttpConnect(session.get(), wide(host).c_str(), port, 0), WinHttpCloseHandle);
    if (!connection) fail("Connect to host");
    Http req(WinHttpOpenRequest(connection.get(), wide(method).c_str(), wide(path).c_str(), nullptr,
        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE), WinHttpCloseHandle);
    DWORD disabled = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
    if (!req || !WinHttpSetOption(req.get(), WINHTTP_OPTION_DISABLE_FEATURE, &disabled, sizeof disabled))
        fail("Configure HTTPS request");
    auto deadline = GetTickCount64() + 15000;
    DWORD size = static_cast<DWORD>(body.size());
    const wchar_t* header = nullptr;
    if (args.contains("body")) {
        header = args.value("contentType", std::string()) == "application/json"
            ? L"Content-Type: application/json; charset=utf-8\r\n"
            : L"Content-Type: text/plain; charset=utf-8\r\n";
    }
    if (!WinHttpSendRequest(req.get(), header, header ? DWORD(-1) : 0, size ? body.data() : nullptr, size, size, 0) ||
        !WinHttpReceiveResponse(req.get(), nullptr)) fail("Send HTTPS request");
    DWORD status = 0, length = sizeof status;
    if (!WinHttpQueryHeaders(req.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_HEADER_NAME_BY_INDEX, &status, &length, WINHTTP_NO_HEADER_INDEX)) fail("Read HTTP status");
    std::string response;
    for (;;) {
        if (GetTickCount64() >= deadline) throw std::runtime_error("HTTP timeout");
        char buffer[16384];
        DWORD count = 0;
        if (!WinHttpReadData(req.get(), buffer, sizeof buffer, &count)) fail("Read HTTP response");
        if (!count) break;
        if (response.size() + count > CAP_TEXT_LIMIT) throw std::length_error("HTTP body too large");
        response.append(buffer, count);
    }
    wide_length(response);
    return {{"status", status}, {"body", std::move(response)}};
}
