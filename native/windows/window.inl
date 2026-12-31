const std::string origin = "https://capillary.invalid/";

std::string page_url(const std::string& path) {
    std::string url = origin;
    const char hex[] = "0123456789ABCDEF";
    for (unsigned char c : path) {
        if (isalnum(c) || strchr("-._~/", c)) url += c;
        else { url += '%'; url += hex[c >> 4]; url += hex[c & 15]; }
    }
    return url;
}

Window::Window(Desktop& owner, const Json& definition)
    : app(owner), spec(definition), id(spec.at("id")), url(page_url(spec.at("page"))) {}

std::wstring menu_text(const std::string& label) {
    std::wstring text;
    for (auto c : wide(label)) {
        if (c == L'&') text += c;
        text += c;
    }
    return text;
}

HMENU build_menu(const Json& entries, bool settings) {
    HMENU bar = CreateMenu();
    std::map<std::string, HMENU> groups;
    auto group = [&](const std::string& label) {
        auto& popup = groups[label];
        if (!popup) {
            popup = CreatePopupMenu();
            AppendMenuW(bar, MF_POPUP, reinterpret_cast<UINT_PTR>(popup), menu_text(label).c_str());
        }
        return popup;
    };
    HMENU file = group("File");
    UINT index = commandBase;
    for (const auto& entry : entries) {
        auto label = menu_text(entry.at("label"));
        auto key = entry.at("key").get<std::string>();
        if (!key.empty()) {
            label += entry.at("shift").get<bool>() ? L"\tCtrl+Shift+" : L"\tCtrl+";
            label += wchar_t(toupper(key[0]));
        }
        AppendMenuW(group(entry.at("menu")), MF_STRING, index++, label.c_str());
    }
    if (settings) AppendMenuW(file, MF_STRING, settingsItem, L"Settings…\tCtrl+,");
    if (GetMenuItemCount(file)) AppendMenuW(file, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(file, MF_STRING, closeItem, L"Close Window\tCtrl+W");
    AppendMenuW(file, MF_STRING, quitItem, L"Exit\tCtrl+Q");
    return bar;
}

bool Window::shortcut(UINT key, bool shift) {
    const auto& items = app.config.at("menu");
    UINT cmd = 0;
#if CAP_HYBRID
    if (!shift && key == VK_OEM_COMMA && chrome.has_settings()) cmd = settingsItem;
#endif
    if (!shift && key == 'W') cmd = closeItem;
    if (!shift && key == 'Q') cmd = quitItem;
    for (size_t i = 0; i < items.size(); ++i) {
        const auto& item = items[i];
        auto letter = item.at("key").get<std::string>();
        if (!letter.empty() && UINT(toupper(letter[0])) == key && item.at("shift") == shift)
            cmd = commandBase + UINT(i);
    }
    if (cmd) PostMessageW(hwnd, WM_COMMAND, cmd, 0);
    return cmd != 0;
}

#if CAP_HYBRID
bool Window::control_key(const MSG& message) {
    auto control = chrome.find(message.hwnd);
    if (!control || (GetKeyState(VK_MENU) & 0x8000)) return false;
    bool shift = (GetKeyState(VK_SHIFT) & 0x8000) != 0;
    if (chrome.settingsWindow && GetAncestor(message.hwnd, GA_ROOT) == chrome.settingsWindow) {
        if ((message.wParam == VK_ESCAPE && !(control->kind == "select" &&
             SendMessageW(control->hwnd, CB_GETDROPPEDSTATE, 0, 0))) ||
            (message.wParam == 'W' && (GetKeyState(VK_CONTROL) & 0x8000))) {
            SendMessageW(chrome.settingsWindow, WM_CLOSE, 0, 0);
            return true;
        }
        if (message.wParam == VK_TAB) {
            if (auto next = GetNextDlgTabItem(chrome.preferences.hwnd, control->hwnd, shift)) {
                SetFocus(next);
                chrome.preferences.reveal(next);
            }
            return true;
        }
    }
    if (GetKeyState(VK_CONTROL) & 0x8000) return shortcut(UINT(message.wParam), shift);
    if (message.wParam == VK_RETURN && control->button()) {
        SendMessageW(control->hwnd, BM_CLICK, 0, 0);
        return true;
    }
    if (message.wParam != VK_TAB) return false;
    if (!chrome.focus(control->hwnd, shift) && controller)
        controller->MoveFocus(shift ? COREWEBVIEW2_MOVE_FOCUS_REASON_PREVIOUS : COREWEBVIEW2_MOVE_FOCUS_REASON_NEXT);
    return true;
}
#endif

RECT frame_size(const Window& window, bool minimum, UINT dpi, DWORD style) {
    const auto& spec = window.spec;
    RECT frame{0, 0, MulDiv(spec.at(minimum ? "min_width" : "width").get<int>(), dpi, 96),
                  MulDiv(spec.at(minimum ? "min_height" : "height").get<int>(), dpi, 96)};
#if CAP_HYBRID
    frame.right += window.chrome.sidebar(dpi);
    frame.bottom += window.chrome.toolbar(frame.right, dpi);
#endif
    AdjustWindowRectExForDpi(&frame, style, TRUE, 0, dpi);
    return frame;
}

LRESULT CALLBACK window_proc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    auto* window = reinterpret_cast<Window*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    if (!window) return DefWindowProcW(hwnd, msg, w, l);
    auto& app = window->app;
    switch (msg) {
    case WM_GETMINMAXINFO: {
        RECT r = frame_size(*window, true, GetDpiForWindow(hwnd), GetWindowLongW(hwnd, GWL_STYLE));
        reinterpret_cast<MINMAXINFO*>(l)->ptMinTrackSize = {r.right - r.left, r.bottom - r.top};
        return 0;
    }
    case WM_DPICHANGED: {
        auto* r = reinterpret_cast<RECT*>(l);
        SetWindowPos(hwnd, nullptr, r->left, r->top, r->right-r->left, r->bottom-r->top,
                     SWP_NOZORDER | SWP_NOACTIVATE);
        return 0;
    }
    case WM_SIZE: window->resize(); break;
    case WM_MOVE: if (window->controller) window->controller->NotifyParentWindowPositionChanged(); break;
    case WM_ACTIVATE: app.send(window, LOWORD(w) == WA_INACTIVE ? CAP_BLURRED : CAP_FOCUSED); break;
    case WM_SETFOCUS:
        if (window->controller) window->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        break;
#if CAP_DESKTOP
    case WM_INITMENUPOPUP:
        update_login(app, reinterpret_cast<HMENU>(w));
        break;
#endif
    case WM_COMMAND: {
#if CAP_HYBRID
        if (l) {
            auto control = window->chrome.find(reinterpret_cast<HWND>(l));
            if (control) {
                if (auto value = control->change(HIWORD(w)))
                    app.send(window, CAP_CONTROL, control->id, Json(*value).dump());
            }
            return 0;
        }
#endif
        UINT command = LOWORD(w);
#if CAP_DESKTOP
        if (command == loginItem && app.desktop.value("loginItem", false)) {
            toggle_login(app, hwnd);
            return 0;
        }
#endif
#if CAP_HYBRID
        if (command == settingsItem) { window->chrome.show_settings(); return 0; }
#endif
        if (command == quitItem) app.quit();
        else if (command == closeItem) window->close();
        else if (command >= commandBase && command - commandBase < app.config["menu"].size())
            app.send(window, CAP_MENU, app.config["menu"][command - commandBase]["id"]);
        return 0;
    }
    case WM_CLOSE: window->close(); return 0;
    }
    return DefWindowProcW(hwnd, msg, w, l);
}

void Window::resize() {
#if CAP_HYBRID
    if (IsIconic(hwnd)) {
        if (controller) controller->put_IsVisible(FALSE);
        return;
    }
#else
    if (!controller) return;
#endif
    RECT bounds{};
    GetClientRect(hwnd, &bounds);
#if CAP_HYBRID
    bounds = chrome.layout(hwnd, bounds);
    if (!controller) return;
#endif
    controller->put_Bounds(bounds);
    controller->put_IsVisible(!IsIconic(hwnd));
}

void Window::close() {
    if (!hwnd) return;
#if CAP_DEV
    pendingUpdate.clear();
#endif
#if CAP_PRESENCE
    if (app.presence.owner == hwnd) app.presence.cancel();
#endif
    auto previous = hwnd;
    hwnd = nullptr;
#if CAP_COMPUTE
    cap_compute_forget(this);
#endif
    ++generation;
    loaded = false;
    SetWindowLongPtrW(previous, GWLP_USERDATA, 0);
    if (messagePanel) PostMessageW(messagePanel, WM_CLOSE, 0, 0);
    cancelPicker = true;
#if CAP_DESKTOP
    if (app.desktop.value("drop", false)) RevokeDragDrop(previous);
#endif
    if (controller) controller->Close();
    view.Reset();
    controller.Reset();
    DestroyWindow(previous);
    app.send(this, CAP_CLOSED);
    if (app.stopping || !app.config.at("quit_on_last_close").get<bool>()) return;
    for (const auto& pair : app.windows) if (pair.second->hwnd) return;
    app.quit();
}

void Window::open() {
    if (hwnd) {
        if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
        SetForegroundWindow(hwnd);
        return;
    }
    DWORD style = WS_OVERLAPPEDWINDOW;
#if CAP_HYBRID
    style |= WS_CLIPCHILDREN;
    if (chrome.hidden) style = (style & ~WS_CAPTION) | WS_POPUP;
#endif
    if (!spec.at("resizable").get<bool>()) style &= ~(WS_MAXIMIZEBOX | WS_THICKFRAME);
    bool minimum = false;
#if CAP_TEST
    minimum = !env(L"CAP_TEST_MINIMUM").empty();
#endif
    RECT size = frame_size(*this, minimum, GetDpiForSystem(), style);
    int width = size.right - size.left, height = size.bottom - size.top;
    RECT work{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &work, 0);
    hwnd = CreateWindowExW(0, L"Capillary.Window", wide(spec.at("title").get<std::string>()).c_str(), style,
        (work.right + work.left - width) / 2, (work.bottom + work.top - height) / 2, width, height,
        nullptr, build_menu(app.config.at("menu"), !spec.at("settings").empty()), GetModuleHandleW(nullptr), nullptr);
    if (!hwnd) throw std::runtime_error("Cannot create window " + id);
#if CAP_HYBRID
    chrome.create(hwnd);
    resize();
#endif
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(this));
#if CAP_DESKTOP
    if (app.desktop.value("loginItem", false))
        add_login(app, GetSubMenu(GetMenu(hwnd), 0));
    if (app.desktop.value("drop", false))
        check(RegisterDragDrop(hwnd, Make<FileDrop>(*this).Get()), "Registering the file drop target");
#endif
    retried = false;
    auto current = ++generation;
    ShowWindow(hwnd, SW_SHOW);
    ComPtr<ICoreWebView2ControllerOptions> options;
    check(app.environment->CreateCoreWebView2ControllerOptions(&options), "WebView2 options");
    check(options->put_IsInPrivateModeEnabled(TRUE), "WebView2 private browsing");
    check(app.environment->CreateCoreWebView2ControllerWithOptions(hwnd, options.Get(),
        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [this, current](HRESULT hr, ICoreWebView2Controller* control) -> HRESULT {
                if (current != generation || app.stopping) {
                    if (control) control->Close();
                    return S_OK;
                }
                try { check(hr, "Cannot create WebView2 controller"); attach(control); }
                catch (const std::exception& e) { app.fail(e.what()); }
                return S_OK;
            }).Get()), "Starting WebView2 controller");
}
