// Reuse the existing Win32 form controls, DPI layout and scrolling. These
// header-only widgets have no dependency on a browser, COM or the web host.
#include "../windows/hybrid.hpp"
using Widget = cap::hybrid::Control *;
#include "host.hpp"
using cap::hybrid::pixels;
using cap::wide;

static string read_widget(Control &c) {
    if (c.kind == "slider") return std::to_string(SendMessageW(c.view->hwnd, TBM_GETPOS, 0, 0));
    if (c.kind == "progress") return std::to_string(SendMessageW(c.view->hwnd, PBM_GETPOS, 0, 0));
    return c.view->value();
}
static void write_widget(Control &c, const string &value) {
    if (c.kind == "slider") SendMessageW(c.view->hwnd, TBM_SETPOS, TRUE, std::stoi(value));
    else if (c.kind == "progress") SendMessageW(c.view->hwnd, PBM_SETPOS, std::stoi(value), 0);
    else if (!c.view->set(value)) throw std::runtime_error("Could not update " + c.id);
}
static void title(Form &form, const string &value) { SetWindowTextW(form.window, wide(value).c_str()); }
static void close_window(Form &form) { DestroyWindow(form.window); }
static void quit() { quitting = true; PostQuitMessage(0); }
static void present(Form &form) {
    ShowWindow(form.window, IsIconic(form.window) ? SW_RESTORE : SW_SHOW);
    UpdateWindow(form.window);
    if (!CAP_TEST && !(CAP_DEV && std::getenv("CAP_DEV_BACKGROUND"))) SetForegroundWindow(form.window);
}

#if CAP_TEST
static void arrow(Control &c, bool right) {
    HWND slider = c.view->hwnd;
    WPARAM key = right ? VK_RIGHT : VK_LEFT;
    SendMessageW(slider, WM_KEYDOWN, key, 1);
    if (IsWindow(slider)) SendMessageW(slider, WM_KEYUP, key, 0xC0000001);
}

static void act(Control &c, const string &value) {
    if (c.kind == "slider") {
        write_widget(c, value);
        SendMessageW(GetParent(c.view->hwnd), WM_HSCROLL, TB_THUMBPOSITION, LPARAM(c.view->hwnd));
    } else if (!c.view->act(value)) std::exit(1);
}
#endif

static std::wstring menu_text(const string &value) {
    std::wstring text;
    for (wchar_t ch : wide(value)) {
        if (ch == L'&') text += L'&';
        text += ch;
    }
    return text;
}

static HMENU menus() {
    if (config.at("menu").empty()) return nullptr;
    HMENU bar = CreateMenu();
    std::map<string, HMENU> groups;
    UINT index = 1;
    for (const auto &item : config.at("menu")) {
        const string group = item.at("menu"), key = item.at("key");
        if (!groups.count(group)) {
            groups[group] = CreatePopupMenu();
            AppendMenuW(bar, MF_POPUP, UINT_PTR(groups[group]), menu_text(group).c_str());
        }
        auto label = menu_text(item.at("label"));
        if (!key.empty()) {
            label += item.at("shift").get<bool>() ? L"\tCtrl+Shift+" : L"\tCtrl+";
            label += wchar_t(key.front() - 'a' + 'A');
        }
        AppendMenuW(groups[group], MF_STRING, index++, label.c_str());
    }
    return bar;
}

static RECT frame_size(Form &form, bool minimum, UINT dpi, DWORD style) {
    int width = form.spec.at(minimum ? "min_width" : "width");
    int height = form.spec.at(minimum ? "min_height" : "height");
    RECT rect{0, 0, pixels(width, dpi), pixels(height, dpi)};
    AdjustWindowRectExForDpi(&rect, style, !config.at("menu").empty(), 0, dpi);
    return rect;
}

static void layout(Form &form) {
    if (!form.panel || !form.panel->hwnd) return;
    RECT rect{};
    GetClientRect(form.window, &rect);
    UINT dpi = GetDpiForWindow(form.window);
    if (!form.font || dpi != form.panel->dpi) {
        HFONT font = cap::hybrid::message_font(dpi);
        for (auto &c : form.panel->controls) {
            SendMessageW(c.hwnd, WM_SETFONT, WPARAM(font), TRUE);
            if (c.caption) SendMessageW(c.caption, WM_SETFONT, WPARAM(font), TRUE);
        }
        if (form.font) DeleteObject(form.font);
        form.font = font;
    }
    form.panel->place(0, 0, rect.right, rect.bottom, dpi);
}

static LRESULT CALLBACK window_proc(HWND window, UINT msg, WPARAM w, LPARAM l) {
    auto *form = reinterpret_cast<Form *>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (msg == WM_NCCREATE) {
        form = static_cast<Form *>(reinterpret_cast<CREATESTRUCTW *>(l)->lpCreateParams);
        form->window = window;
        SetWindowLongPtrW(window, GWLP_USERDATA, LONG_PTR(form));
    }
    if (!form || form->window != window) return DefWindowProcW(window, msg, w, l);
    switch (msg) {
    case WM_SIZE:
        layout(*form);
        return 0;
    case WM_DPICHANGED: {
        auto rect = reinterpret_cast<RECT *>(l);
        SetWindowPos(window, nullptr, rect->left, rect->top, rect->right - rect->left,
                     rect->bottom - rect->top, SWP_NOZORDER | SWP_NOACTIVATE);
        return 0;
    }
    case WM_GETMINMAXINFO: {
        auto rect = frame_size(*form, true, GetDpiForWindow(window), GetWindowLongW(window, GWL_STYLE));
        reinterpret_cast<MINMAXINFO *>(l)->ptMinTrackSize = {rect.right - rect.left, rect.bottom - rect.top};
        return 0;
    }
    case WM_COMMAND:
        if (l) {
            for (auto &entry : form->controls) {
                auto &c = entry.second;
                if (c.view->hwnd != HWND(l) || c.kind == "label" || c.kind == "slider" || c.kind == "progress") continue;
                if (auto value = c.view->change(HIWORD(w)))
                    send_event(CAP_CONTROL, form, c.id, Json(*value).dump());
                return 0;
            }
        } else if (LOWORD(w) && LOWORD(w) <= config.at("menu").size()) {
            send_event(CAP_MENU, form, config.at("menu").at(LOWORD(w) - 1).at("id"));
        }
        return 0;
    case WM_ACTIVATE:
        send_event(LOWORD(w) == WA_INACTIVE ? CAP_BLURRED : CAP_FOCUSED, form);
        return 0;
    case WM_NCDESTROY:
        SetWindowLongPtrW(window, GWLP_USERDATA, 0);
        if (form->font) DeleteObject(form->font);
        form->font = nullptr;
        closed(*form);
        break;
    }
    return DefWindowProcW(window, msg, w, l);
}

// A trackbar notifies its immediate parent. Handle those messages before
// Panel interprets them as scroll commands for the document itself.
static LRESULT CALLBACK panel_proc(HWND hwnd, UINT msg, WPARAM w, LPARAM l, UINT_PTR id, DWORD_PTR data) {
    auto &form = *reinterpret_cast<Form *>(data);
    if (msg == WM_HSCROLL && l) {
        for (auto &entry : form.controls) {
            auto &c = entry.second;
            if (c.kind != "slider" || c.view->hwnd != HWND(l)) continue;
            if (!form.open || c.updating || !IsWindowEnabled(c.view->hwnd)) return 0;
            auto value = read_widget(c);
            if (value == c.accepted) return 0;
            c.accepted = value;
            send_event(CAP_CONTROL, &form, c.id, Json(value).dump());
            return 0;
        }
        return 0;
    }
    return cap::hybrid::Panel::proc(hwnd, msg, w, l, id, DWORD_PTR(form.panel.get()));
}

static void create_panel(Form &form) {
    using cap::hybrid::child;
    auto &panel = *form.panel;
    panel.hwnd = child(form.window, WC_STATICW, nullptr, WS_CLIPCHILDREN | SS_NOTIFY);
    if (!SetWindowSubclass(panel.hwnd, panel_proc, 1, DWORD_PTR(&form)))
        throw std::runtime_error("Cannot create native control panel");
    for (auto &widget : panel.controls) {
        bool slider = widget.kind == "slider";
        if (slider || widget.kind == "progress") {
            // The preceding static caption names its sibling for MSAA and UI Automation.
            widget.caption = child(panel.hwnd, WC_STATICW, widget.label.c_str(),
                                   SS_NOPREFIX | SS_CENTERIMAGE | SS_ENDELLIPSIS);
            DWORD style = widget.spec.at("enabled").get<bool>() ? 0 : WS_DISABLED;
            if (slider) {
                widget.hwnd = child(panel.hwnd, TRACKBAR_CLASSW, widget.label.c_str(),
                                    style | WS_TABSTOP | TBS_NOTICKS | TBS_TOOLTIPS);
                SendMessageW(widget.hwnd, TBM_SETRANGE, TRUE, MAKELPARAM(0, 100));
                SendMessageW(widget.hwnd, TBM_SETLINESIZE, 0, 1);
                SendMessageW(widget.hwnd, TBM_SETPAGESIZE, 0, 10);
            } else {
                widget.hwnd = child(panel.hwnd, PROGRESS_CLASSW, widget.label.c_str(), style);
                SendMessageW(widget.hwnd, PBM_SETRANGE32, 0, 100);
            }
        } else {
            widget.create(panel.hwnd);
            if (widget.kind == "label") SendMessageW(widget.hwnd, EM_SETREADONLY, TRUE, 0);
        }
        auto &c = form.controls.emplace(widget.id, Control{&form, widget.id, widget.kind, widget.spec, &widget}).first->second;
        if (slider || widget.kind == "progress") update(c, widget.spec.at("value"));
    }
}

static void create_window(Form &form) {
    form.panel.reset();
    form.rows = Json::array();
    for (auto group : {"toolbar", "sidebar", "controls", "settings"})
        for (const auto &control : form.spec.at(group)) {
            form.rows.push_back(control);
            if (control.at("kind") == "dropdown") form.rows.back()["kind"] = "select";
        }
    DWORD style = WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN;
    if (!form.spec.at("resizable").get<bool>()) style &= ~(WS_THICKFRAME | WS_MAXIMIZEBOX);
    bool minimum = CAP_TEST && std::getenv("CAP_TEST_MINIMUM") && *std::getenv("CAP_TEST_MINIMUM") == '1';
    auto rect = frame_size(form, minimum, GetDpiForSystem(), style);
    auto window = CreateWindowExW(0, L"Capillary.Plain", wide(form.spec.at("title").get<string>()).c_str(),
        style, CW_USEDEFAULT, CW_USEDEFAULT, rect.right - rect.left, rect.bottom - rect.top,
        nullptr, menus(), GetModuleHandleW(nullptr), &form);
    if (!window) throw std::runtime_error("Cannot create a native window");
    form.panel = std::make_unique<cap::hybrid::Panel>(form.rows, false);
    create_panel(form);
    layout(form);
}

static bool key_event(Form &form, MSG &message) {
    if (message.message != WM_KEYDOWN) return false;
    if (message.wParam == VK_TAB) {
        HWND focus = GetNextDlgTabItem(form.panel->hwnd, GetFocus() == form.window ? nullptr : GetFocus(),
                                      GetKeyState(VK_SHIFT) < 0);
        if (focus) {
            SetFocus(focus);
            form.panel->reveal(focus);
        }
        return true;
    }
    if (GetKeyState(VK_CONTROL) >= 0) return false;
    for (const auto &item : config.at("menu")) {
        const string key = item.at("key");
        if (!key.empty() && message.wParam == WPARAM(key.front() - 'a' + 'A') &&
            item.at("shift").get<bool>() == (GetKeyState(VK_SHIFT) < 0)) {
            send_event(CAP_MENU, &form, item.at("id"));
            return true;
        }
    }
    return false;
}

static int run_host() {
    INITCOMMONCONTROLSEX controls{sizeof controls, ICC_STANDARD_CLASSES | ICC_BAR_CLASSES | ICC_PROGRESS_CLASS};
    InitCommonControlsEx(&controls);
    WNDCLASSW cls{};
    cls.hInstance = GetModuleHandleW(nullptr);
    cls.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    cls.hIcon = LoadIconW(cls.hInstance, MAKEINTRESOURCEW(101));
    cls.hbrBackground = GetSysColorBrush(COLOR_BTNFACE);
    cls.lpszClassName = L"Capillary.Plain";
    cls.lpfnWndProc = window_proc;
    if (!RegisterClassW(&cls)) return 1;
    startup();
#if CAP_TEST
    smoke();
#elif CAP_DEV
    if (std::getenv("CAP_DEV_ROOT")) SetTimer(nullptr, 0, 80, [](HWND, UINT, UINT_PTR, DWORD) {
        DWORD available;
        if (!PeekNamedPipe(GetStdHandle(STD_INPUT_HANDLE), nullptr, 0, nullptr, &available, nullptr)) quit();
    });
#endif
    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        auto root = GetAncestor(message.hwnd, GA_ROOT);
        auto form = root ? reinterpret_cast<Form *>(GetWindowLongPtrW(root, GWLP_USERDATA)) : nullptr;
        if (form && key_event(*form, message)) continue;
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    return 0;
}
