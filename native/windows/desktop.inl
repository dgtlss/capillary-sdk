// Desktop integrations run on the host STA. Only declared commands and
// sanitized activation payloads cross into Blood.
constexpr UINT loginItem = 3, showItem = 4, trayMessage = WM_APP + 2;
constexpr UINT_PTR notificationTimer = 2, backgroundTimer = 3;
constexpr ULONG_PTR activationTag = 0x43415031;

Window& desktop_target(Desktop& app) {
    HWND active = GetActiveWindow();
    Window* first = nullptr;
    Window* initial = nullptr;
    for (const auto& spec : app.config.at("windows")) {
        Window* window = app.find(spec.at("id"));
        if (!initial && spec.at("visible").get<bool>()) initial = window;
        if (!window || !window->hwnd) continue;
        if (window->hwnd == active) return *window;
        if (!first) first = window;
    }
    return first ? *first : *initial; // Blood requires at least one initially visible window
}

bool send_activation(Desktop& app, Window* window, const char* name, std::string payload) {
    if (app.quitting || app.stopping || !cap_reserve(&app.budget, payload.size())) return false;
    app.send(window, CAP_ACTIVATED, name, std::move(payload));
    return true;
}

void activate(Desktop& app, const wchar_t* line) {
    int count = 0;
    auto args = CommandLineToArgvW(line, &count);
    if (!args) return;
    std::vector<std::string> values;
    for (int i = 1; i < count; ++i) {
        try { values.push_back(utf8(args[i])); }
        catch (const std::system_error&) {} // malformed UTF-16 from another process
    }
    LocalFree(args);
    shell_arguments(app.desktop, values, [&](const char* name, std::string payload) {
        send_activation(app, nullptr, name, std::move(payload));
    });
}

bool forward_instance(Desktop& app) {
    UINT32 length = 0;
    app.packaged = GetCurrentPackageFullName(&length, nullptr) == ERROR_INSUFFICIENT_BUFFER;
    if (CAP_TEST || !app.desktop.value("singleInstance", false)) return false;
    app.instanceName = L"Capillary." + wide(app.metadata.at("id").get<std::string>());
    if (CAP_DEV) app.instanceName += L".dev";
    auto mutexName = L"Local\\" + app.instanceName;
    app.instance = CreateMutexW(nullptr, FALSE, mutexName.c_str());
    if (!app.instance) throw std::runtime_error("Cannot check for an existing instance.");
    if (GetLastError() != ERROR_ALREADY_EXISTS) return false;

    // The first process can still be between CreateMutex and CreateWindowEx.
    HWND other = nullptr;
    for (int attempt = 0; !other && attempt < 100; ++attempt) {
        other = FindWindowW(L"Capillary.Events", app.instanceName.c_str());
        if (!other) Sleep(25);
    }
    DWORD pid = 0;
    if (other) GetWindowThreadProcessId(other, &pid);
    HANDLE process = pid ? OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid) : nullptr;
    std::wstring exe(32768, 0);
    DWORD size = DWORD(exe.size());
    bool same = process && QueryFullProcessImageNameW(process, 0, exe.data(), &size) &&
                !_wcsicmp(exe.c_str(), app.executable.c_str());
    if (process) CloseHandle(process);
    if (!same) throw std::runtime_error("Cannot verify the running application.");
    AllowSetForegroundWindow(pid);
    auto line = GetCommandLineW();
    COPYDATASTRUCT packet{activationTag, DWORD((wcslen(line) + 1) * sizeof(wchar_t)), line};
    DWORD_PTR accepted = 0;
    if (!SendMessageTimeoutW(other, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&packet),
                             SMTO_ABORTIFHUNG | SMTO_BLOCK, 5000, &accepted) || !accepted)
        throw std::runtime_error("The running application could not receive this launch.");
    return true;
}

// Installed apps expose a disabled MSIX StartupTask in Windows Settings.
// Portable apps use the per-user Run key only after a native menu click.
constexpr wchar_t runKey[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";

void add_login(Desktop& app, HMENU menu) {
    if (CAP_TEST || CAP_DEV) return;
    InsertMenuW(menu, 0, MF_BYPOSITION | MF_STRING, loginItem,
                app.packaged ? L"Startup Apps Settings…" : L"Start at Sign-in");
    InsertMenuW(menu, 1, MF_BYPOSITION | MF_SEPARATOR, 0, nullptr);
}

std::wstring login_name(Desktop& app) {
    return L"Capillary." + wide(app.metadata.at("id").get<std::string>());
}

bool login_enabled(Desktop& app) {
    wchar_t value[261]{};
    DWORD bytes = sizeof value;
    return RegGetValueW(HKEY_CURRENT_USER, runKey, login_name(app).c_str(), RRF_RT_REG_SZ, nullptr,
                        value, &bytes) == ERROR_SUCCESS && L"\"" + app.executable + L"\"" == value;
}

void update_login(Desktop& app, HMENU menu) {
    if (CAP_TEST || CAP_DEV || app.packaged || !app.desktop.value("loginItem", false)) return;
    CheckMenuItem(menu, loginItem, MF_BYCOMMAND | (login_enabled(app) ? MF_CHECKED : MF_UNCHECKED));
}

void toggle_login(Desktop& app, HWND owner) {
    if (CAP_TEST || CAP_DEV) return;
    bool success = false;
    if (app.packaged) {
        success = reinterpret_cast<INT_PTR>(ShellExecuteW(owner, L"open", L"ms-settings:startupapps",
                                                         nullptr, nullptr, SW_SHOWNORMAL)) > 32;
    } else {
        auto name = login_name(app);
        auto command = L"\"" + app.executable + L"\"";
        if (login_enabled(app))
            success = RegDeleteKeyValueW(HKEY_CURRENT_USER, runKey, name.c_str()) == ERROR_SUCCESS;
        else if (command.size() <= 260)
            success = RegSetKeyValueW(HKEY_CURRENT_USER, runKey, name.c_str(), REG_SZ, command.c_str(),
                                      DWORD((command.size() + 1) * sizeof(wchar_t))) == ERROR_SUCCESS;
    }
    if (!success) MessageBoxW(owner, L"Cannot change startup preferences.", L"Capillary", MB_ICONWARNING);
}

const Json& desktop_command(Desktop& app, const Json& id) {
    for (const auto& entry : app.config.at("menu")) if (entry.at("id") == id) return entry;
    throw std::runtime_error("Unknown desktop menu item: " + id.dump());
}

void popup(Desktop& app, Window* source, const Json& items, POINT point) {
    HWND owner = source ? source->hwnd : app.events;
    auto generation = source ? source->generation : 0;
    HMENU menu = CreatePopupMenu();
    if (!menu) return;
    if (!source) AppendMenuW(menu, MF_STRING, showItem, L"Show Window");
    UINT index = commandBase;
    for (const auto& id : items) {
        auto label = menu_text(desktop_command(app, id).at("label"));
        AppendMenuW(menu, MF_STRING, index++, label.c_str());
    }
    if (!source) {
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, quitItem, L"Exit");
        SetForegroundWindow(owner);
    }
    UINT selected = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON,
                                   point.x, point.y, 0, owner, nullptr);
    DestroyMenu(menu);
    if (!source) PostMessageW(owner, WM_NULL, 0, 0);
    if (!selected || app.quitting || (source && generation != source->generation)) return;
    if (selected == showItem) desktop_target(app).open();
    else if (selected == quitItem) app.quit();
    else if (selected >= commandBase && selected - commandBase < items.size()) {
        auto& window = source ? *source : desktop_target(app);
        if (!window.hwnd) window.open();
        app.send(&window, CAP_MENU, items[selected - commandBase]);
    }
}

void install_context_menu(Window& window, ICoreWebView2_22* web, ICoreWebView2Settings* settings) {
    auto& options = window.app.desktop;
    bool custom = options.contains("contextMenu") && !options.at("contextMenu").empty();
    check(settings->put_AreDefaultContextMenusEnabled(custom), "Context menus");
    if (!custom) return;
    EventRegistrationToken token{};
    check(web->add_ContextMenuRequested(Callback<ICoreWebView2ContextMenuRequestedEventHandler>(
        [&window](ICoreWebView2* sender, ICoreWebView2ContextMenuRequestedEventArgs* args) -> HRESULT {
            HRESULT hr = args->put_Handled(TRUE);
            POINT point{};
            if (FAILED(hr) || sender != window.view.Get() || FAILED(args->get_Location(&point))) return hr;
            ClientToScreen(window.hwnd, &point);
            // Never run a nested menu loop inside a WebView2 callback.
            window.app.post([&window, point, current = window.generation] {
                if (window.hwnd && current == window.generation)
                    popup(window.app, &window, window.app.desktop.at("contextMenu"), point);
            });
            return S_OK;
        }).Get(), &token), "Native context menu");
}

// Only actual file paths from the Shell reach Blood. Keep WebView2's own
// external drag support disabled, including HTML file inputs and navigation.
struct FileDrop final : RuntimeClass<RuntimeClassFlags<ClassicCom>, IDropTarget> {
    Window& window;
    HWND owner;
    bool available = false;
    FORMATETC format{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};

    explicit FileDrop(Window& target) : window(target), owner(target.hwnd) {}
    HRESULT STDMETHODCALLTYPE DragEnter(IDataObject* data, DWORD keys, POINTL point, DWORD* effect) override {
        available = data->QueryGetData(&format) == S_OK;
        return DragOver(keys, point, effect);
    }
    HRESULT STDMETHODCALLTYPE DragOver(DWORD, POINTL, DWORD* effect) override {
        *effect &= available ? DROPEFFECT_COPY : DROPEFFECT_NONE;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE DragLeave() override { available = false; return S_OK; }
    HRESULT STDMETHODCALLTYPE Drop(IDataObject* data, DWORD, POINTL, DWORD* effect) override {
        bool copy = (*effect & DROPEFFECT_COPY) != 0;
        *effect = DROPEFFECT_NONE;
        STGMEDIUM medium{};
        if (!available || !copy || FAILED(data->GetData(&format, &medium))) return S_OK;
        struct ReleaseData { STGMEDIUM* value; ~ReleaseData() { ReleaseStgMedium(value); } } release{&medium};
        if (medium.tymed != TYMED_HGLOBAL || owner != window.hwnd || window.app.quitting) return S_OK;
        try {
            auto drop = reinterpret_cast<HDROP>(medium.hGlobal);
            UINT count = DragQueryFileW(drop, 0xffffffff, nullptr, 0);
            if (!count || count > 4096) return S_OK;
            Json paths = Json::array();
            size_t bytes = 0;
            for (UINT i = 0; i < count; ++i) {
                UINT length = DragQueryFileW(drop, i, nullptr, 0);
                if (!length || length >= 32768) return S_OK;
                std::wstring path(length + 1, 0);
                if (DragQueryFileW(drop, i, path.data(), length + 1) != length) return S_OK;
                path.resize(length);
                if (!Path(path).is_absolute()) return S_OK;
                auto value = utf8(path);
                bytes += value.size();
                if (bytes > CAP_MAX_REQUEST) return S_OK;
                paths.push_back(std::move(value));
            }
            if (send_activation(window.app, &window, "drop", paths.dump())) *effect = DROPEFFECT_COPY;
        } catch (const std::exception&) { return E_FAIL; }
        return S_OK;
    }
};

NOTIFYICONDATAW icon_data(Desktop& app) {
    NOTIFYICONDATAW icon{};
    icon.cbSize = sizeof icon;
    icon.hWnd = app.events;
    icon.uID = 1;
    return icon;
}

template<size_t N>
void shell_text(wchar_t (&dest)[N], const Json& value) {
    auto text = wide(value.get<std::string>());
    if (text.size() >= N) {
        text.resize(N - 2);
        if (IS_HIGH_SURROGATE(text.back())) text.pop_back();
        text += L'…';
    }
    wcscpy_s(dest, N, text.c_str());
}

bool add_icon(Desktop& app) {
    auto data = icon_data(app);
    data.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP | NIF_SHOWTIP;
    data.uCallbackMessage = trayMessage;
    data.hIcon = LoadIconW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(101));
    if (!data.hIcon) data.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    shell_text(data.szTip, app.desktop.contains("tray") ? app.desktop.at("tray").at("title") : app.metadata.at("name"));
    app.icon = Shell_NotifyIconW(NIM_ADD, &data) != FALSE;
    if (app.icon) {
        data.uVersion = NOTIFYICON_VERSION_4;
        Shell_NotifyIconW(NIM_SETVERSION, &data);
    }
    return app.icon;
}

void remove_icon(Desktop& app) {
    KillTimer(app.events, notificationTimer);
    auto data = icon_data(app);
    Shell_NotifyIconW(NIM_DELETE, &data);
    app.icon = false;
}

Json desktop_notify(Desktop& app, const Json& op) {
    if (!app.desktop.value("notifications", false)) return error("forbidden", "Notifications disabled.");
    if (CAP_TEST) return ok();
    if (!app.icon && !add_icon(app)) return error("notification", "Notification area unavailable.");
    auto data = icon_data(app);
    data.uFlags = NIF_INFO;
    data.dwInfoFlags = NIIF_INFO | NIIF_RESPECT_QUIET_TIME;
    shell_text(data.szInfoTitle, op.at("key"));
    shell_text(data.szInfo, op.at("text") == "" ? op.at("key") : op.at("text"));
    bool sent = Shell_NotifyIconW(NIM_MODIFY, &data) != FALSE;
    if (!app.desktop.contains("tray") && (!sent || !SetTimer(app.events, notificationTimer, 60000, nullptr)))
        remove_icon(app);
    return sent ? ok() : error("notification", "Could not send notification.");
}

void desktop_ready(Desktop& app) {
    const auto& options = app.desktop;
    if (options.contains("contextMenu"))
        for (const auto& id : options.at("contextMenu")) desktop_command(app, id);
    if (options.contains("tray"))
        for (const auto& id : options.at("tray").at("items")) desktop_command(app, id);
    if (options.contains("shortcuts")) {
        int index = 0;
        for (const auto& shortcut : options.at("shortcuts")) {
            auto id = desktop_command(app, shortcut.at("menu")).at("id").get<std::string>();
            if (CAP_TEST) continue;
            UINT mods = MOD_CONTROL | MOD_ALT | MOD_NOREPEAT;
            if (shortcut.value("shift", false)) mods |= MOD_SHIFT;
            UINT key = UINT(toupper(shortcut.at("key").get<std::string>().at(0)));
            if (RegisterHotKey(app.events, ++index, mods, key)) app.hotkeys[index] = shortcut;
            else fprintf(stderr, "Capillary: Global shortcut unavailable for %s.\n", id.c_str());
        }
    }
    if (options.contains("background")) {
        int seconds = options.at("background").at("intervalSeconds").get<int>();
        if (seconds < 1 || seconds > 86400 || !SetTimer(app.events, backgroundTimer, seconds * 1000, nullptr))
            throw std::runtime_error("Cannot start background timer.");
        app.tickSeconds = seconds;
    }
    if (CAP_TEST) return;
    app.integrationsReady = true;
    app.taskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");
    if (options.contains("tray") && !add_icon(app)) fprintf(stderr, "Capillary: Tray icon unavailable.\n");
    activate(app, GetCommandLineW());
    for (const auto& line : app.launches) activate(app, line.c_str());
    app.launches.clear();
}

std::optional<LRESULT> desktop_message(Desktop& app, UINT msg, WPARAM w, LPARAM l) {
    if (msg == WM_CLOSE) return 0; // dispatch window lives until Desktop::finish
    if (msg == WM_TIMER && w == backgroundTimer) {
        if (app.tickSeconds && !app.tickPending && !app.quitting && !app.stopping) {
            bool open = false;
            for (const auto& pair : app.windows) if (pair.second->hwnd) { open = true; break; }
            Json tick = {{"intervalSeconds", app.tickSeconds}, {"windowsOpen", open}};
            app.tickPending = send_activation(app, nullptr, "background", tick.dump());
        }
        return 0;
    }
    if (app.quitting || app.stopping || CAP_TEST) return {};
    if (msg == WM_POWERBROADCAST && app.integrationsReady && app.desktop.value("powerEvents", false)) {
        // Windows also broadcasts PBT_APMRESUMESUSPEND on user-initiated wakes.
        if (w == PBT_APMSUSPEND || w == PBT_APMRESUMEAUTOMATIC) {
            const char* name = w == PBT_APMSUSPEND ? "suspend" : "resume";
#if CAP_PRESENCE
            app.presence.cancel();
            for (auto& pair : app.windows) {
                Window& window = *pair.second;
                const auto& grants = window.spec.at("permissions");
                if (window.loaded && std::find(grants.begin(), grants.end(), "UserPresence") != grants.end())
                    window.post({{"event", "cap.presence.power"}, {"json", Json(name).dump()}});
            }
#endif
            send_activation(app, nullptr, name, "null");
        }
        return TRUE;
    }
    if (msg == WM_COPYDATA) {
        auto packet = reinterpret_cast<const COPYDATASTRUCT*>(l);
        if (!app.instance || !packet || packet->dwData != activationTag || !packet->lpData ||
            packet->cbData < 2 || packet->cbData > 65536 || packet->cbData % sizeof(wchar_t)) return FALSE;
        auto line = static_cast<const wchar_t*>(packet->lpData);
        size_t length = packet->cbData / sizeof(wchar_t);
        if (wcsnlen(line, length) != length - 1 || length == 1) return FALSE;
        if (!app.integrationsReady) {
            if (app.launches.size() >= CAP_MAX_PENDING) return FALSE;
            app.launches.emplace_back(line);
        } else {
            activate(app, line);
            app.post([&app] { if (!app.quitting) desktop_target(app).open(); });
        }
        return TRUE;
    }
    if (app.taskbarCreated && msg == app.taskbarCreated) {
        app.icon = false;
        if (app.desktop.contains("tray")) add_icon(app);
        return 0;
    }
    if (msg == WM_HOTKEY) {
        auto key = app.hotkeys.find(int(w));
        if (key != app.hotkeys.end() && key->second.value("background", false)) {
            send_activation(app, nullptr, "shortcut", key->second.at("menu").dump());
        } else if (key != app.hotkeys.end()) {
            auto& window = desktop_target(app);
            if (!window.hwnd) window.open();
            app.send(&window, CAP_MENU, key->second.at("menu"));
        }
        return 0;
    }
    if (msg == WM_TIMER && w == notificationTimer) {
        if (app.icon && !app.desktop.contains("tray")) remove_icon(app);
        return 0;
    }
    if (msg == trayMessage && app.icon && HIWORD(l) == 1) {
        switch (LOWORD(l)) {
        case NIN_BALLOONUSERCLICK:
            if (app.desktop.value("notifications", false) && app.desktop.value("notificationClicks", false))
                send_activation(app, nullptr, "notification", "null");
            [[fallthrough]];
        case NIN_SELECT: case NIN_KEYSELECT:
            desktop_target(app).open();
            break;
        case WM_CONTEXTMENU:
            if (app.desktop.contains("tray")) {
                POINT point{short(LOWORD(w)), short(HIWORD(w))};
                popup(app, nullptr, app.desktop.at("tray").at("items"), point);
            }
            break;
        }
        return 0;
    }
    return {};
}
