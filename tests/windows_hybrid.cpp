// Build with CAP_TEST=1, files.cpp and the cached nlohmann/json header.
// Uses real Win32 child windows without starting WebView2 or Blood.
#include "../native/windows/hybrid.hpp"
#include <cassert>

using namespace cap::hybrid;
static Chrome* chrome;
static std::vector<std::string> events;

static LRESULT CALLBACK receive(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    if (msg == WM_COMMAND && l) {
        auto control = chrome->find(reinterpret_cast<HWND>(l));
        if (control) {
            if (auto value = control->change(HIWORD(w))) events.push_back(control->id + "=" + *value);
        }
        return 0;
    }
    return DefWindowProcW(hwnd, msg, w, l);
}

int main() {
    WNDCLASSW wc{};
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpfnWndProc = receive;
    wc.lpszClassName = L"Capillary.HybridTest";
    assert(RegisterClassW(&wc));

    auto spec = Json::parse(R"({
        "titlebar":"unified", "vibrancy":true,
        "toolbar":[
            {"id":"run","label":"Save & Run","kind":"button","value":"","enabled":true},
            {"id":"query","label":"Filter","kind":"search","value":"Crème 🌍","enabled":true}
        ],
        "sidebar":[
            {"id":"locked","label":"Locked","kind":"button","value":"","enabled":false},
            {"id":"check","label":"Check","kind":"toggle","value":"false","enabled":true}
        ],
        "settings":[
            {"id":"compact","label":"Compact","kind":"toggle","value":"false","enabled":true},
            {"id":"edit","label":"Name","kind":"text","value":"Alice","enabled":true},
            {"id":"sort","label":"Sort","kind":"select","value":"PDF","items":["pdf","PDF"],"enabled":true}
        ]
    })");
    Chrome ui(spec);
    chrome = &ui;
    for (int pass = 0; pass < 2; ++pass) {
        HWND parent = CreateWindowW(wc.lpszClassName, L"Test", WS_OVERLAPPEDWINDOW, 0, 0, 900, 600,
                                    nullptr, nullptr, wc.hInstance, nullptr);
        assert(parent);
        events.clear();
        ui.create(parent);
        UINT dpi = GetDpiForWindow(parent);
        int width = pixels(320, dpi) + ui.sidebar(dpi);
        auto page = ui.layout(parent, {0, 0, width, pixels(80, dpi) + ui.toolbar(width, dpi)});
        assert(page.right - page.left == pixels(320, dpi) && page.bottom - page.top == pixels(80, dpi));
        assert(page.left == ui.sidebar(dpi) && page.top == ui.toolbar(width, dpi));
        assert(ui.settingsWindow && !IsWindowVisible(ui.settingsWindow));
        assert(ui.find("compact")->act("true") && ui.find("compact")->value() == "true");
        assert((events == std::vector<std::string>{"compact=true"}));
        events.clear();
        ShowWindow(parent, SW_SHOWNOACTIVATE);
        ui.show_settings();
        assert(IsWindowVisible(ui.settingsWindow) && GetWindow(ui.settingsWindow, GW_OWNER) == parent);
        SendMessageW(ui.settingsWindow, WM_CLOSE, 0, 0);
        assert(!IsWindowVisible(ui.settingsWindow));
        assert(!ui.find("missing") && !ui.find("locked")->act(""));
        auto query = ui.find("query"), toggle = ui.find("check"), sort = ui.find("sort");
        assert(query->value() == "Crème 🌍" && toggle->value() == "false" && sort->value() == "PDF");
        assert(query->set("Inbox") && query->value() == "Inbox");
        assert(!query->act("line\nbreak") && !query->act(std::string(4097, 'a')));
        SetWindowTextW(query->hwnd, std::wstring(2049, L'é').c_str());
        assert(query->value() == "Inbox");
        assert(!toggle->act("yes") && !sort->act("Pdf") && sort->value() == "PDF");
        assert(events.empty());
        assert(ui.find("run")->act(""));
        assert(query->act("新しい 🌍"));
        assert(toggle->act("") && toggle->value() == "true");
        assert(toggle->act("false") && toggle->value() == "false");
        assert(sort->act("pdf") && sort->value() == "pdf");
        assert(SetWindowTextW(ui.find("edit")->hwnd, L"Zoe"));
        assert((events == std::vector<std::string>{
            "run=", "query=新しい 🌍", "check=true", "check=false", "sort=pdf", "edit=Zoe"}));
        assert(DestroyWindow(parent));
        assert(!ui.settingsWindow);
    }
    spec["titlebar"] = "hidden";
    for (auto section : {"toolbar", "sidebar", "settings"}) spec.at(section).clear();
    Chrome hidden(spec);
    assert(hidden.hidden && hidden.toolbar(400, 96) > 0);
    assert(hidden.sidebar(96) == 0 && !hidden.has_settings());
}
