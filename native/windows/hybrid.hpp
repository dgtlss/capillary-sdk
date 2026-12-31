#pragma once
#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <json.hpp>
#include <algorithm>
#include <system_error>
#include <type_traits>
#include <vector>
#include "files.hpp"

namespace cap {
namespace hybrid {
using Json = nlohmann::json;

inline int pixels(int units, UINT dpi) { return MulDiv(units, dpi, 96); }

inline HFONT message_font(UINT dpi) {
    NONCLIENTMETRICSW metrics{};
    metrics.cbSize = sizeof metrics;
    if (!SystemParametersInfoForDpi(SPI_GETNONCLIENTMETRICS, sizeof metrics, &metrics, 0, dpi)) return nullptr;
    return CreateFontIndirectW(&metrics.lfMessageFont);
}

inline HWND child(HWND parent, PCWSTR cls, PCWSTR text, DWORD style, DWORD ex = 0) {
    HWND hwnd = CreateWindowExW(ex, cls, text, WS_CHILD | WS_VISIBLE | style, 0, 0, 0, 0,
                                parent, nullptr, GetModuleHandleW(nullptr), nullptr);
    if (!hwnd) throw std::runtime_error("Cannot create a native control");
    return hwnd;
}

struct Control {
    const Json& spec;
    std::string id, kind, lastText;
    std::wstring label;
    HWND hwnd = nullptr, caption = nullptr;
    int width = 0, labelWidth = 0;
    bool updating = false;

    explicit Control(const Json& item) : spec(item), id(item.at("id")), kind(item.at("kind")),
        label(wide(item.at("label").get<std::string>())) {}

    bool button() const { return kind == "button" || kind == "toggle"; }

    std::string value() const {
        if (kind == "button") return "";
        if (kind == "toggle") return SendMessageW(hwnd, BM_GETCHECK, 0, 0) == BST_CHECKED ? "true" : "false";
        if (kind == "select") {
            LRESULT index = SendMessageW(hwnd, CB_GETCURSEL, 0, 0);
            return index == CB_ERR ? "" : spec.at("items").at(size_t(index)).get<std::string>();
        }
        std::wstring text(GetWindowTextLengthW(hwnd) + 1, 0);
        text.resize(GetWindowTextW(hwnd, text.data(), int(text.size())));
        return utf8(text);
    }

    std::optional<std::string> change(UINT code) {
        if (updating || !IsWindowEnabled(hwnd) ||
            code != (button() ? BN_CLICKED : kind == "select" ? CBN_SELCHANGE : EN_CHANGE))
            return std::nullopt;
        if (code != EN_CHANGE) return value();
        std::string text;
        try { text = value(); }
        catch (const std::system_error&) {
            // EDIT can notify between the two halves of a surrogate pair.
            return std::nullopt;
        }
        // EM_SETLIMITTEXT counts UTF-16 units. Blood limits UTF-8 bytes.
        if (text.size() > 4096) {
            set(lastText);
            SendMessageW(hwnd, EM_SETSEL, -1, -1);
            return std::nullopt;
        }
        lastText = text;
        return text;
    }

    // WM_SETTEXT sends EN_CHANGE synchronously. BM_SETCHECK and CB_SETCURSEL
    // do not notify the parent. Both initial values and Blood effects are silent.
    bool set(const std::string& text, bool silent = true) {
        if (kind == "button") return text.empty();
        if (kind == "toggle") {
            if (text != "true" && text != "false") return false;
            SendMessageW(hwnd, BM_SETCHECK, text == "true" ? BST_CHECKED : BST_UNCHECKED, 0);
            return true;
        }
        if (kind == "select") {
            // CB_FINDSTRINGEXACT folds case. Blood choices are case-sensitive.
            size_t index = 0;
            for (const auto& item : spec.at("items")) {
                if (item == text) return SendMessageW(hwnd, CB_SETCURSEL, index, 0) != CB_ERR;
                ++index;
            }
            return false;
        }
        if (text.size() > 4096 || text.find_first_of("\r\n\0", 0, 3) != text.npos) return false;
        auto input = wide(text);
        updating = silent;
        bool success = SetWindowTextW(hwnd, input.c_str()) != FALSE;
        updating = false;
        if (success) lastText = text;
        return success;
    }

    void create(HWND parent) {
        DWORD style = WS_TABSTOP | (spec.at("enabled").get<bool>() ? 0 : WS_DISABLED);
        if (button()) {
            std::wstring title;
            for (auto c : label) {
                if (c == L'&') title += c;
                title += c;
            }
            hwnd = child(parent, WC_BUTTONW, title.c_str(), style | (kind == "toggle" ? BS_AUTOCHECKBOX : BS_PUSHBUTTON));
        } else {
            // A preceding static label supplies the accessible name of the field.
            caption = child(parent, WC_STATICW, label.c_str(), SS_NOPREFIX | SS_CENTERIMAGE | SS_ENDELLIPSIS);
            if (kind == "select") {
                hwnd = child(parent, WC_COMBOBOXW, nullptr, style | CBS_DROPDOWNLIST | WS_VSCROLL);
                for (const auto& item : spec.at("items")) {
                    auto text = wide(item.get<std::string>());
                    if (SendMessageW(hwnd, CB_ADDSTRING, 0, LPARAM(text.c_str())) < 0)
                        throw std::runtime_error("Cannot add native choice");
                }
            } else {
                hwnd = child(parent, WC_EDITW, nullptr, style | ES_AUTOHSCROLL, WS_EX_CLIENTEDGE);
                SendMessageW(hwnd, EM_SETLIMITTEXT, 4096, 0);
                if (kind == "search") SendMessageW(hwnd, EM_SETCUEBANNER, TRUE, LPARAM(label.c_str()));
            }
        }
        if (!set(spec.at("value"))) throw std::runtime_error("Cannot initialize native control " + id);
    }

#if CAP_TEST
    bool act(const std::string& text) {
        if (!IsWindowEnabled(hwnd)) return false;
        if (button()) {
            if (!text.empty()) {
                if (kind != "toggle" || (text != "true" && text != "false")) return false;
                if (value() == text) return true;
            }
            // BM_CLICK needs an active window with a laid-out button. A closed
            // Settings window still has controls, but no usable mouse target.
            if (!IsWindowVisible(hwnd)) {
                if (kind == "toggle" && !set(value() == "true" ? "false" : "true")) return false;
                SendMessageW(GetParent(hwnd), WM_COMMAND, MAKEWPARAM(0, BN_CLICKED), LPARAM(hwnd));
            } else {
                SendMessageW(hwnd, BM_CLICK, 0, 0);
            }
            return true;
        }
        if (!set(text, false)) return false;
        if (kind == "select")
            SendMessageW(GetParent(hwnd), WM_COMMAND, MAKEWPARAM(0, CBN_SELCHANGE), LPARAM(hwnd));
        return true;
    }
#endif
};

struct Panel {
    std::vector<Control> controls;
    HWND hwnd = nullptr;
    bool horizontal, draggable;
    int length = 8;
    UINT dpi = 96;

    Panel(const Json& items, bool row, bool drag = false) : horizontal(row), draggable(drag) {
        for (const auto& item : items) controls.emplace_back(item);
        if (controls.empty()) return;
        if (horizontal) {
            HDC dc = GetDC(nullptr);
            HFONT font = message_font(96);
            HGDIOBJ old = font ? SelectObject(dc, font) : nullptr;
            for (auto& c : controls) {
                SIZE size{};
                GetTextExtentPoint32W(dc, c.label.c_str(), int(c.label.size()), &size);
                c.labelWidth = std::min<int>(size.cx, 192) + 8;
                c.width = c.button() ? std::max(76, c.labelWidth + 28) : c.labelWidth + 156;
                length += c.width + 8;
            }
            if (font) { SelectObject(dc, old); DeleteObject(font); }
            ReleaseDC(nullptr, dc);
        } else {
            for (const auto& c : controls) length += c.button() ? 40 : 62;
        }
    }

    int axis() const { return horizontal ? SB_HORZ : SB_VERT; }

    void arrange() {
        RECT area{};
        GetClientRect(hwnd, &area);
        int pos = GetScrollPos(hwnd, axis());
        int start = 8;
        auto px = [this](int n) { return pixels(n, dpi); };
        for (auto& c : controls) {
            int x = horizontal ? px(start) - pos : px(10);
            int y = horizontal ? px(8) : px(start) - pos;
            int width = horizontal ? px(c.width) : area.right - px(20);
            if (c.caption) {
                int label = horizontal ? px(c.labelWidth) : width;
                MoveWindow(c.caption, x, y, label, px(horizontal ? 30 : 22), TRUE);
                if (horizontal) { x += label; width -= label; }
                else y += px(22);
            }
            MoveWindow(c.hwnd, x, y, width, px(c.kind == "select" ? 240 : 30), TRUE);
            start += horizontal ? c.width + 8 : c.button() ? 40 : 62;
        }
    }

    void scroll(int pos) {
        SetScrollPos(hwnd, axis(), pos, TRUE);
        arrange();
    }

    void reveal(HWND target) {
        RECT r{}, area{};
        GetWindowRect(target, &r);
        MapWindowPoints(nullptr, hwnd, reinterpret_cast<POINT*>(&r), 2);
        GetClientRect(hwnd, &area);
        int start = horizontal ? r.left : r.top;
        int end = horizontal ? r.right - area.right : r.bottom - area.bottom;
        if (start < 0 || end > 0) scroll(GetScrollPos(hwnd, axis()) + (start < 0 ? start : end));
    }

    static LRESULT CALLBACK proc(HWND hwnd, UINT msg, WPARAM w, LPARAM l, UINT_PTR, DWORD_PTR data) {
        auto& panel = *reinterpret_cast<Panel*>(data);
        if (msg == WM_COMMAND) return SendMessageW(GetParent(hwnd), msg, w, l);
        if (msg == WM_LBUTTONDOWN && panel.draggable)
            return SendMessageW(GetParent(hwnd), WM_NCLBUTTONDOWN, HTCAPTION, GetMessagePos());
        if (msg == WM_MOUSEWHEEL || msg == WM_HSCROLL || msg == WM_VSCROLL) {
            SCROLLINFO info{};
            info.cbSize = sizeof info;
            info.fMask = SIF_ALL;
            GetScrollInfo(hwnd, panel.axis(), &info);
            int step = pixels(40, panel.dpi);
            if (msg == WM_MOUSEWHEEL) info.nPos -= MulDiv(GET_WHEEL_DELTA_WPARAM(w), step, WHEEL_DELTA);
            else switch (LOWORD(w)) {
                case SB_LINEUP: info.nPos -= step; break;
                case SB_LINEDOWN: info.nPos += step; break;
                case SB_PAGEUP: info.nPos -= info.nPage; break;
                case SB_PAGEDOWN: info.nPos += info.nPage; break;
                case SB_THUMBTRACK: case SB_THUMBPOSITION: info.nPos = info.nTrackPos; break;
                default: return 0;
            }
            panel.scroll(info.nPos);
            return 0;
        }
        return DefSubclassProc(hwnd, msg, w, l);
    }

    void create(HWND parent) {
        if (controls.empty() && !draggable) return;
        hwnd = child(parent, WC_STATICW, nullptr, WS_CLIPCHILDREN | SS_NOTIFY);
        if (!SetWindowSubclass(hwnd, proc, 1, DWORD_PTR(this))) throw std::runtime_error("Cannot create control panel");
        for (auto& c : controls) c.create(hwnd);
    }

    void place(int x, int y, int width, int height, UINT scale) {
        if (!hwnd) return;
        dpi = scale;
        MoveWindow(hwnd, x, y, width, height, TRUE);
        SCROLLINFO info{sizeof info, SIF_RANGE | SIF_PAGE, 0, pixels(length, dpi) - 1,
                        UINT(horizontal ? width : height), 0, 0};
        SetScrollInfo(hwnd, axis(), &info, TRUE);
        arrange();
    }
};

struct Chrome {
    bool hidden, unified, vibrancy;
    Panel top, left, preferences;
    HWND settingsWindow = nullptr;
    HFONT font = nullptr;
    UINT dpi = 0;

    explicit Chrome(const Json& spec) : hidden(spec.at("titlebar") == "hidden"),
        unified(spec.at("titlebar") == "unified"), vibrancy(spec.at("vibrancy")),
        top(spec.at("toolbar"), true, hidden || (unified && !spec.at("toolbar").empty())),
        left(spec.at("sidebar"), false), preferences(spec.at("settings"), false) {}
    ~Chrome() { if (font) DeleteObject(font); }

    int sidebar(UINT scale) const { return left.controls.empty() ? 0 : pixels(192, scale); }
    bool has_settings() const { return !preferences.controls.empty(); }

    static LRESULT CALLBACK settings_proc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
        auto chrome = reinterpret_cast<Chrome*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (msg == WM_NCCREATE) {
            chrome = static_cast<Chrome*>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, LONG_PTR(chrome));
        }
        if (!chrome) return DefWindowProcW(hwnd, msg, w, l);
        switch (msg) {
        case WM_COMMAND:
            return SendMessageW(GetWindow(hwnd, GW_OWNER), msg, w, l);
        case WM_SIZE:
            if (chrome->preferences.hwnd)
                chrome->preferences.place(0, 0, LOWORD(l), HIWORD(l), GetDpiForWindow(hwnd));
            return 0;
        case WM_DPICHANGED: {
            auto r = reinterpret_cast<RECT*>(l);
            SetWindowPos(hwnd, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top,
                         SWP_NOZORDER | SWP_NOACTIVATE);
            return 0;
        }
        case WM_CLOSE:
            ShowWindow(hwnd, SW_HIDE);
            return 0;
        case WM_NCDESTROY:
            chrome->settingsWindow = nullptr;
            chrome->preferences.hwnd = nullptr;
            break;
        }
        return DefWindowProcW(hwnd, msg, w, l);
    }

    void create_settings(HWND owner) {
        if (!has_settings()) return;
        WNDCLASSW wc{};
        wc.hInstance = GetModuleHandleW(nullptr);
        wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wc.hbrBackground = GetSysColorBrush(COLOR_BTNFACE);
        wc.lpszClassName = L"Capillary.Settings";
        wc.lpfnWndProc = settings_proc;
        if (!RegisterClassW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS)
            throw std::runtime_error("Cannot register Settings");
        settingsWindow = CreateWindowExW(WS_EX_TOOLWINDOW, wc.lpszClassName, L"Settings",
            WS_POPUP | WS_CAPTION | WS_SYSMENU | WS_CLIPCHILDREN, 0, 0, 0, 0, owner, nullptr, wc.hInstance, this);
        if (!settingsWindow) throw std::runtime_error("Cannot create Settings");
        preferences.create(settingsWindow);
    }

    void show_settings() {
        if (!settingsWindow) return;
        if (!IsWindowVisible(settingsWindow)) {
            RECT area{};
            GetWindowRect(GetWindow(settingsWindow, GW_OWNER), &area);
            MONITORINFO monitor{sizeof monitor};
            GetMonitorInfoW(MonitorFromRect(&area, MONITOR_DEFAULTTONEAREST), &monitor);
            auto work = monitor.rcWork;
            int width = std::min<int>(pixels(360, dpi), work.right - work.left);
            int height = std::min<int>(pixels(std::min(520, preferences.length + 56), dpi), work.bottom - work.top);
            int x = std::clamp<int>((area.left + area.right - width) / 2, work.left, work.right - width);
            int y = std::clamp<int>((area.top + area.bottom - height) / 2, work.top, work.bottom - height);
            MoveWindow(settingsWindow, x, y, width, height, TRUE);
            ShowWindow(settingsWindow, SW_SHOW);
        }
        SetForegroundWindow(settingsWindow);
        if (auto first = GetNextDlgTabItem(preferences.hwnd, nullptr, FALSE)) SetFocus(first);
    }
    int toolbar(int width, UINT scale) const {
        if (top.controls.empty()) return hidden ? pixels(16, scale) : 0;
        return pixels(46, scale) + (pixels(top.length, scale) > width ? GetSystemMetricsForDpi(SM_CYHSCROLL, scale) : 0);
    }

    void create(HWND parent) {
        // Older DWM versions simply reject unsupported Windows 11 attributes.
        if (vibrancy) {
            constexpr DWORD mainWindow = 2; // DWMSBT_MAINWINDOW
            DwmSetWindowAttribute(parent, 38 /* DWMWA_SYSTEMBACKDROP_TYPE */, &mainWindow, sizeof mainWindow);
        } else if (unified) {
            auto color = GetSysColor(COLOR_BTNFACE);
            DwmSetWindowAttribute(parent, 35 /* DWMWA_CAPTION_COLOR */, &color, sizeof color);
        }
        top.create(parent);
        left.create(parent);
        create_settings(parent);
        dpi = 0;
    }

    RECT layout(HWND parent, RECT client) {
        UINT scale = GetDpiForWindow(parent);
        if (scale != dpi) {
            dpi = scale;
            HFONT next = message_font(dpi);
            for (auto* panel : {&top, &left, &preferences}) for (auto& c : panel->controls) {
                if (c.caption) SendMessageW(c.caption, WM_SETFONT, WPARAM(next), TRUE);
                SendMessageW(c.hwnd, WM_SETFONT, WPARAM(next), TRUE);
            }
            if (font) DeleteObject(font);
            font = next;
        }
        int y = toolbar(client.right, dpi);
        int start = sidebar(dpi), end = client.right;
        top.place(0, 0, client.right, y, dpi);
        left.place(0, y, start, client.bottom - y, dpi);
        return {start, y, end, client.bottom};
    }

    template<class Key> Control* find(const Key& key) {
        for (auto* panel : {&top, &left, &preferences}) for (auto& c : panel->controls) {
            if constexpr (std::is_same_v<Key, HWND>) {
                if (c.hwnd == key) return &c;
            } else if (c.id == key) return &c;
        }
        return nullptr;
    }

    // WebView2 is the final tab stop. A null origin means focus left the page.
    bool focus(HWND origin, bool reverse) {
        Panel* order[] = {&top, &left};
        if (reverse) std::swap(order[0], order[1]);
        for (auto* panel : order) {
            auto& controls = panel->controls;
            for (size_t i = 0; i < controls.size(); ++i) {
                auto hwnd = controls[reverse ? controls.size() - 1 - i : i].hwnd;
                if (origin) {
                    if (origin == hwnd) origin = nullptr;
                    continue;
                }
                if (!IsWindowEnabled(hwnd)) continue;
                SetFocus(hwnd);
                panel->reveal(hwnd);
                return true;
            }
        }
        return false;
    }
};
} // namespace hybrid
} // namespace cap
