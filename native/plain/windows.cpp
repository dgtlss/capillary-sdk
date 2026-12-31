// Reuse the existing Win32 controls and DPI helpers. These
// header-only widgets have no dependency on a browser, COM or the web host.
#include "../windows/hybrid.hpp"
using Widget = cap::hybrid::Control *;
#include "host.hpp"
using cap::hybrid::pixels;
using cap::wide;

static string read_widget(Control &c) {
    if (c.kind == "heading") return {};
    if (c.kind == "list") {
        auto index = SendMessageW(c.view->hwnd, LB_GETCURSEL, 0, 0);
        return index == LB_ERR ? "" : c.spec.at("items").at(size_t(index)).get<string>();
    }
    if (c.kind == "editor" || c.kind == "memo") {
        // EDIT uses CRLF. Blood and the other two hosts use LF.
        auto value = c.view->value();
        for (size_t i = 0; (i = value.find("\r\n", i)) != string::npos; ++i) value.erase(i, 1);
        return value;
    }
    if (c.kind == "slider") return std::to_string(SendMessageW(c.view->hwnd, TBM_GETPOS, 0, 0));
    if (c.kind == "progress") return std::to_string(SendMessageW(c.view->hwnd, PBM_GETPOS, 0, 0));
    return c.view->value();
}
static void write_widget(Control &c, const string &value) {
    if (c.kind == "heading") return;
    if (c.kind == "list") {
        const auto &items = c.spec.at("items");
        size_t index = 0;
        while (items.at(index) != value) ++index;
        SendMessageW(c.view->hwnd, LB_SETCURSEL, index, 0);
    } else if (c.kind == "editor" || c.kind == "memo") {
        std::wstring text;
        for (auto ch : wide(value)) {
            if (ch == L'\n') text += L'\r';
            text += ch;
        }
        if (!SetWindowTextW(c.view->hwnd, text.c_str())) throw std::runtime_error("Cannot update " + c.id);
    } else if (c.kind == "slider") SendMessageW(c.view->hwnd, TBM_SETPOS, TRUE, std::stoi(value));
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

static bool key_event(Form &, MSG &);
static void enter(Control &c) {
    MSG message{};
    message.hwnd = c.view->hwnd;
    message.message = WM_KEYDOWN;
    message.wParam = VK_RETURN;
    if (!key_event(*c.form, message)) std::exit(1);
}

static void act(Control &c, const string &value) {
    if (c.kind == "editor" || c.kind == "list") {
        // Multiline EDIT does not send EN_CHANGE for WM_SETTEXT.
        update(c, value);
        auto code = c.kind == "editor" ? EN_CHANGE : LBN_SELCHANGE;
        SendMessageW(GetParent(c.view->hwnd), WM_COMMAND, MAKEWPARAM(0, code), LPARAM(c.view->hwnd));
    } else if (c.kind == "slider") {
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

// The browser host only needs a single strip of controls. Here each row
// advances by its tallest field, with the same DPI transform for scrolling.
static void arrange(Form &form) {
    auto &panel = *form.panel;
    auto px = [&](int n) { return pixels(n, panel.dpi); };
    RECT area{};
    GetClientRect(panel.hwnd, &area);
    int y = 10;
    int scroll = GetScrollPos(panel.hwnd, SB_VERT);
    for (size_t i = 0; i < panel.controls.size();) {
        size_t end = row_end(form.rows, i);
        int count = int(end - i);
        int step = (area.right - px(10)) / count;
        int tallest = 0;
        for (int col = 0; i < end; ++i, ++col) {
            auto &widget = panel.controls[i];
            int x = px(10) + col * step, width = std::max(1, step - px(10));
            int caption = widget.caption ? 22 : 0;
            int height = widget.kind == "list" || widget.kind == "editor" || widget.kind == "memo"
                ? widget_height(widget.spec) : 30;
            if (widget.caption) MoveWindow(widget.caption, x, px(y) - scroll, width, px(caption), TRUE);
            MoveWindow(widget.hwnd, x, px(y + caption) - scroll, width,
                       px(widget.kind == "select" ? 240 : height), TRUE);
            tallest = std::max(tallest, height + caption);
        }
        y += tallest + 10;
    }
    panel.length = y;
}

static void scroll_to(Form &form, int pos) {
    SetScrollPos(form.panel->hwnd, SB_VERT, pos, TRUE);
    arrange(form);
}

static void reveal(Form &form, HWND focus) {
    HWND panel = form.panel->hwnd;
    RECT rect{}, area{};
    GetWindowRect(focus, &rect);
    MapWindowPoints(nullptr, panel, reinterpret_cast<POINT *>(&rect), 2);
    GetClientRect(panel, &area);
    if (rect.top < 0 || rect.bottom > area.bottom)
        scroll_to(form, GetScrollPos(panel, SB_VERT) + (rect.top < 0 ? rect.top : rect.bottom - area.bottom));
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
    auto &panel = *form.panel;
    panel.dpi = dpi;
    MoveWindow(panel.hwnd, 0, 0, rect.right, rect.bottom, TRUE);
    if (!panel.length) arrange(form);
    SCROLLINFO info{sizeof info, SIF_RANGE | SIF_PAGE, 0, pixels(panel.length, dpi) - 1, UINT(rect.bottom), 0, 0};
    SetScrollInfo(panel.hwnd, SB_VERT, &info, TRUE);
    arrange(form);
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
                if (c.kind == "memo" || c.kind == "heading") return 0;
                if (c.kind == "list" || c.kind == "editor") {
                    if (c.kind == "list" && HIWORD(w) == LBN_DBLCLK) submit(c);
                    else if (HIWORD(w) == (c.kind == "list" ? LBN_SELCHANGE : EN_CHANGE)) {
                        // An EDIT may notify between UTF-16 surrogate halves.
                        try { changed(c); } catch (const std::system_error &) { return 0; }
                    }
                    return 0;
                }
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
    if (msg == WM_COMMAND) return SendMessageW(GetParent(hwnd), msg, w, l);
    if (msg == WM_MOUSEWHEEL || msg == WM_VSCROLL) {
        SCROLLINFO info{};
        info.cbSize = sizeof info;
        info.fMask = SIF_ALL;
        GetScrollInfo(hwnd, SB_VERT, &info);
        int line = pixels(40, form.panel->dpi);
        if (msg == WM_MOUSEWHEEL) info.nPos -= MulDiv(GET_WHEEL_DELTA_WPARAM(w), line, WHEEL_DELTA);
        else switch (LOWORD(w)) {
            case SB_LINEUP: info.nPos -= line; break;
            case SB_LINEDOWN: info.nPos += line; break;
            case SB_PAGEUP: info.nPos -= info.nPage; break;
            case SB_PAGEDOWN: info.nPos += info.nPage; break;
            case SB_THUMBTRACK: case SB_THUMBPOSITION: info.nPos = info.nTrackPos; break;
            default: return 0;
        }
        scroll_to(form, info.nPos);
        return 0;
    }
    return DefSubclassProc(hwnd, msg, w, l);
}

static void create_panel(Form &form) {
    using cap::hybrid::child;
    auto &panel = *form.panel;
    panel.length = 0;
    panel.hwnd = child(form.window, WC_STATICW, nullptr, WS_CLIPCHILDREN | WS_VSCROLL | SS_NOTIFY);
    if (!SetWindowSubclass(panel.hwnd, panel_proc, 1, DWORD_PTR(&form)))
        throw std::runtime_error("Cannot create native control panel");
    for (auto &widget : panel.controls) {
        bool slider = widget.kind == "slider";
        bool multiline = widget.kind == "editor" || widget.kind == "memo";
        bool custom = slider || widget.kind == "progress" || widget.kind == "list" || multiline;
        if (widget.kind == "heading") {
            widget.hwnd = child(panel.hwnd, WC_STATICW, widget.label.c_str(),
                                SS_NOPREFIX | SS_CENTERIMAGE | SS_ENDELLIPSIS);
        } else if (custom) {
            // The preceding static caption names its sibling for MSAA and UI Automation.
            widget.caption = child(panel.hwnd, WC_STATICW, widget.label.c_str(),
                                   SS_NOPREFIX | SS_CENTERIMAGE | SS_ENDELLIPSIS);
            DWORD style = widget.spec.at("enabled").get<bool>() ? 0 : WS_DISABLED;
            if (widget.kind == "list") {
                widget.hwnd = child(panel.hwnd, WC_LISTBOXW, nullptr,
                    style | WS_TABSTOP | WS_VSCROLL | LBS_NOTIFY | LBS_NOINTEGRALHEIGHT, WS_EX_CLIENTEDGE);
                for (const auto &item : widget.spec.at("items")) {
                    auto text = wide(item.get<string>());
                    if (SendMessageW(widget.hwnd, LB_ADDSTRING, 0, LPARAM(text.c_str())) < 0)
                        throw std::runtime_error("Cannot add native list item");
                }
            } else if (multiline) {
                widget.hwnd = child(panel.hwnd, WC_EDITW, nullptr, style | WS_TABSTOP | ES_MULTILINE |
                    ES_WANTRETURN | ES_AUTOVSCROLL | WS_VSCROLL | (widget.kind == "memo" ? ES_READONLY : 0),
                    WS_EX_CLIENTEDGE);
                // Worst case: each of 4096 LF bytes becomes two UTF-16 code units.
                SendMessageW(widget.hwnd, EM_SETLIMITTEXT, 8192, 0);
            } else if (slider) {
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
        if (custom) update(c, widget.spec.at("value"));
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
    if (message.wParam == VK_RETURN) {
        for (auto &entry : form.controls) {
            auto &c = entry.second;
            if (c.view->hwnd == message.hwnd && c.spec.at("submit") != "") {
                submit(c);
                return true;
            }
        }
    }
    if (message.wParam == VK_TAB) {
        HWND focus = GetNextDlgTabItem(form.panel->hwnd, GetFocus() == form.window ? nullptr : GetFocus(),
                                      GetKeyState(VK_SHIFT) < 0);
        if (focus) {
            SetFocus(focus);
            reveal(form, focus);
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
