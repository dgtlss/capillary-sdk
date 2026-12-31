#include <windows.h>
#include <commctrl.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <wrl.h>
#include <WebView2.h>
#include <json.hpp>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <deque>
#include <fstream>
#include <functional>
#include <map>
#include <mutex>
#include <thread>
#include "files.hpp"
#if CAP_PRESENCE
#include "presence.hpp"
#endif
#if CAP_HYBRID
#include "hybrid.hpp"
#endif
#if CAP_DESKTOP
#include <appmodel.h>
#include "activation.hpp"
#endif
extern "C" {
#include "runtime.h"
#if CAP_COMPUTE
#include "compute.h"
#endif
#include "files.h"
}

namespace cap {
using namespace Microsoft::WRL;
using Json = nlohmann::json;
using Path = std::filesystem::path;
using Clock = std::chrono::steady_clock;
using Task = std::function<void()>;
using namespace std::string_literals;

void check(HRESULT hr, const char* operation) {
    if (FAILED(hr)) {
        char code[16];
        snprintf(code, sizeof code, "0x%08lX", static_cast<unsigned long>(hr));
        throw std::runtime_error(std::string(operation) + " (" + code + ")");
    }
}

struct Text {
    PWSTR value = nullptr;
    ~Text() { CoTaskMemFree(value); }
    std::string str() const { return value ? utf8(value) : ""; }
};

std::wstring env(const wchar_t* name) {
    DWORD size = GetEnvironmentVariableW(name, nullptr, 0);
    if (!size) return {};
    std::wstring value(size, 0);
    value.resize(GetEnvironmentVariableW(name, value.data(), size));
    return value;
}

std::string contents(const Path& path) {
    std::ifstream input(path, std::ios::binary);
    if (!input) throw std::runtime_error("Could not read " + path.u8string());
    return {std::istreambuf_iterator<char>(input), {}};
}

Json ok(Json value = nullptr) { return {{"ok", true}, {"value", std::move(value)}}; }
Json error(const char* code, const char* message) {
    return {{"ok", false}, {"error", {{"code", code}, {"message", message}}}};
}

struct Queue {
    std::mutex lock;
    std::condition_variable wake;
    std::deque<Task> tasks;

    void add(Task task) {
        std::lock_guard<std::mutex> guard(lock);
        tasks.emplace_back(std::move(task));
        wake.notify_one();
    }
    Task next() {
        std::unique_lock<std::mutex> guard(lock);
        wake.wait(guard, [&] { return !tasks.empty(); });
        Task task = std::move(tasks.front());
        tasks.pop_front();
        return task;
    }
};

struct Window;
struct Desktop {
    Clock::time_point launched = Clock::now();
    uint64_t session = 0;
    Json config, metadata;
    Path root, storage, profile;
    std::string installer;
    ComPtr<ICoreWebView2Environment10> environment;
    std::map<std::string, std::unique_ptr<Window>> windows;
    HWND events = nullptr;
    Queue jobs, results;
    std::thread worker;
#if CAP_SERVICES
    Queue background;
    std::thread ioWorker;
#endif
#if CAP_PRESENCE
    Presence presence;
#endif
    cap_budget budget{};
    bool stopping = false, quitting = false;
    int status = 0;
#if CAP_DESKTOP
    Json desktop;
    std::wstring executable, instanceName;
    HANDLE instance = nullptr;
    std::deque<std::wstring> launches;
    std::map<int, Json> hotkeys;
    UINT taskbarCreated = 0;
    bool icon = false, packaged = false, integrationsReady = false;
    int tickSeconds = 0;
    bool tickPending = false;
#endif
#if CAP_TEST
    std::string clipboard;
    bool ran = false;
#endif

    void start();
    void ready(ICoreWebView2Environment* web);
    void quit(int code = 0);
    void finish();
    void fail(const std::string& problem);
    void apply(const Json& actions);
    void send(Window* source, cap_kind kind, std::string name = "", std::string payload = "null",
              Json request = nullptr);
    void post(Task task) {
        results.add(std::move(task));
        PostMessageW(events, WM_APP + 1, 0, 0);
    }
    Window* find(const std::string& id) {
        auto it = windows.find(id);
        return it == windows.end() ? nullptr : it->second.get();
    }
};

struct Window {
    Desktop& app;
    Json spec;
    std::string id, url;
    HWND hwnd = nullptr, messagePanel = nullptr;
    std::thread picker;
    std::atomic<bool> cancelPicker{false};
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> view;
    uint64_t generation = 0;
    unsigned pending = 0;
    bool loaded = false, retried = false;
    bool dialog = false;
#if CAP_DEV
    std::string pendingUpdate;
#endif
#if CAP_HYBRID
    hybrid::Chrome chrome{spec};
    bool control_key(const MSG& message);
#endif
#if CAP_TEST
    bool testFile = false;
    double readyMs = 0;
    void smoke();
    void test(const Json& command);
    void report(Json result);
#endif
    Window(Desktop& owner, const Json& definition);
    void open();
    void close();
    void attach(ICoreWebView2Controller* control);
    void resize();
    void navigate();
    void assets(ICoreWebView2WebResourceRequestedEventArgs* args);
    void message(const Json& envelope);
    void native(const Json& op, const Json& request);
    void choose(const Json& op, const Json& request);
    void alert(const Json& op, const Json& request);
    bool shortcut(UINT key, bool shift);
    bool trusted(std::string_view uri) const {
        return uri.substr(0, uri.find('#')) == url;
    }
    void post(const Json& message) {
        if (view) view->PostWebMessageAsJson(wide(message.dump()).c_str());
    }
    void respond(const Json& request, const std::string& result) {
        post({{"documentId", request.at("documentId")}, {"id", request.at("id")}, {"reply", result}});
    }
};

constexpr UINT commandBase = 100;
constexpr UINT closeItem = 1, quitItem = 2, settingsItem = 5;
#if CAP_DESKTOP
std::wstring menu_text(const std::string& label);
#include "desktop.inl"
#endif
#if CAP_SERVICES
#include "services.inl"
#endif
#include "requests.inl"
#include "window.inl"
#include "operations.inl"
#include "webview.inl"
#if CAP_TEST
#include "smoke.inl"
#endif

// The dispatch window remains available when there are no visible windows
// and while a Win32 modal dialog is running a nested message loop.
LRESULT CALLBACK dispatch(HWND hwnd, UINT message, WPARAM w, LPARAM l) {
    auto app = reinterpret_cast<Desktop*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    if (!app) return DefWindowProcW(hwnd, message, w, l);
    try {
#if CAP_DESKTOP
        if (auto result = desktop_message(*app, message, w, l)) return *result;
#endif
#if CAP_PRESENCE
        if (message == Presence::completed) {
            app->presence.finish();
            return 0;
        }
#endif
        if (message == WM_APP + 1) {
            if (!app->stopping) {
                Task task;
                {
                    std::lock_guard<std::mutex> guard(app->results.lock);
                    if (app->results.tasks.empty()) return 0;
                    task = std::move(app->results.tasks.front());
                    app->results.tasks.pop_front();
                }
                task();
            }
            return 0;
        }
#if CAP_DEV
        if (message == WM_TIMER) {
            HANDLE pipe = GetStdHandle(STD_INPUT_HANDLE);
            DWORD available = 0, count = 0;
            char buffer[128];
            if (!PeekNamedPipe(pipe, nullptr, 0, nullptr, &available, nullptr) ||
                (available && !ReadFile(pipe, buffer, sizeof buffer, &count, nullptr))) app->quit();
            else if (count && memchr(buffer, 'r', count)) {
                std::ifstream input(app->root.parent_path() / L"hot.json", std::ios::binary);
                std::string update{std::istreambuf_iterator<char>(input), {}};
                input.close();
                for (auto& pair : app->windows) {
                    auto& window = *pair.second;
                    if (!window.view) continue;
                    // Page scripts can run before NavigationCompleted. Deliver the first
                    // edit to the installed listener as soon as its document is ready.
                    if (!window.loaded) {
                        window.pendingUpdate = (count == 1 && !update.empty() && window.pendingUpdate.empty())
                            ? update : "{}";
                    } else if (count > 1 || update.empty()) window.view->Reload();
                    else window.post({{"hot", update}});
                }
            }
            return 0;
        }
#endif
    } catch (const std::exception& e) { app->fail(e.what()); return 0; }
    return DefWindowProcW(hwnd, message, w, l);
}

void Desktop::fail(const std::string& problem) {
    fprintf(stderr, "Capillary: %s\n", problem.c_str());
#if !CAP_TEST && !CAP_DEV
    if (!stopping && !GetStdHandle(STD_ERROR_HANDLE))
        MessageBoxW(nullptr, wide(problem).c_str(), L"Capillary", MB_ICONERROR);
#endif
    quit(1);
}

void Desktop::quit(int code) {
    if (stopping) return;
    quitting = true;
    if (code) status = code;
    bool waiting = false;
    for (auto& pair : windows) {
        auto& window = *pair.second;
        if (window.picker.joinable()) {
            window.cancelPicker = true;
            waiting = true;
        }
        if (window.messagePanel) PostMessageW(window.messagePanel, WM_CLOSE, 0, 0);
    }
    // Keep dispatching until all picker threads have released their owners.
    if (waiting) return;
    stopping = true;
    PostQuitMessage(status);
}

void Desktop::finish() {
#if CAP_COMPUTE
    cap_compute_shutdown();
#endif
    stopping = true;
#if CAP_DESKTOP
    if (tickSeconds) KillTimer(events, backgroundTimer);
#endif
    for (auto& pair : windows) pair.second->close();
    if (worker.joinable()) {
        jobs.add([this] {
            auto packet = cap_dispatch(session, CAP_QUITTING, "", "", "null");
            cap_release(&packet);
        });
        jobs.add({});
        worker.join();
    }
#if CAP_SERVICES
    if (ioWorker.joinable()) {
        {
            std::lock_guard<std::mutex> guard(background.lock);
            background.tasks.clear();
        }
        background.add({});
        ioWorker.join();
    }
#endif
    if (session) cap_destroy(session);
#if CAP_DESKTOP
    if (icon) remove_icon(*this);
    for (auto& key : hotkeys) UnregisterHotKey(events, key.first);
    if (instance) CloseHandle(instance);
#endif
    if (events) DestroyWindow(events);
    results.tasks.clear();
    environment.Reset();
}

void Desktop::ready(ICoreWebView2Environment* web) {
    check(web->QueryInterface(IID_PPV_ARGS(&environment)), "Update the WebView2 Runtime");
#if CAP_SERVICES
    ioWorker = std::thread([this] {
        while (Task task = background.next()) task();
    });
#endif
    worker = std::thread([this] {
        while (Task task = jobs.next()) {
            try { task(); }
            catch (const std::exception& e) {
                post([this, message = std::string(e.what())] { fail(message); });
            }
        }
    });
    send(nullptr, CAP_STARTED);
    for (const auto& spec : config.at("windows")) {
        auto window = std::make_unique<Window>(*this, spec);
        const auto id = window->id;
        windows[id] = std::move(window);
        bool show = spec.at("visible");
#if CAP_TEST
        show = show || wide(id) == env(L"CAP_TEST_WINDOW");
#endif
        if (show) windows[id]->open();
    }
#if CAP_DESKTOP
    desktop_ready(*this);
#endif
}

void Desktop::start() {
    std::wstring path(32768, 0);
    path.resize(GetModuleFileNameW(nullptr, path.data(), DWORD(path.size())));
    Path resources = Path(path).parent_path() / L"resources";
    metadata = Json::parse(contents(resources / L"app.json"));
    installer = contents(resources / L"bridge.js");
    root = resources / L"web";
    Text local;
    check(SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_CREATE, nullptr, &local.value), "LocalAppData");
    Path data = Path(local.value) / wide(metadata.at("id").get<std::string>());
    storage = data / L"Store";
    profile = data / L"WebView2";
#if CAP_TEST
    storage = Path(env(L"CAP_TEST_DIR")) / L"Store";
    profile = Path(local.value) / L"Capillary" / L"SmokeWebView2";
#elif CAP_DEV
    if (!env(L"CAP_DEV_ROOT").empty()) root = env(L"CAP_DEV_ROOT");
#endif
    WNDCLASSW wc{};
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpfnWndProc = dispatch;
    wc.lpszClassName = L"Capillary.Events";
    if (!RegisterClassW(&wc)) throw std::runtime_error("Cannot register the dispatch window");
#if CAP_DESKTOP
    desktop = metadata.value("desktop", Json::object());
    executable = path;
    if (forward_instance(*this)) return quit();
    // A hidden top-level HWND can receive Explorer's TaskbarCreated broadcast.
    events = CreateWindowExW(WS_EX_TOOLWINDOW, wc.lpszClassName, instanceName.c_str(), WS_POPUP,
                             0, 0, 0, 0, nullptr, nullptr, wc.hInstance, nullptr);
#else
    events = CreateWindowExW(0, wc.lpszClassName, nullptr, 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, wc.hInstance, nullptr);
#endif
    if (!events) throw std::runtime_error("Cannot create the dispatch window");
    SetWindowLongPtrW(events, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(this));
    wc.lpfnWndProc = window_proc;
    wc.lpszClassName = L"Capillary.Window";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(wc.hInstance, MAKEINTRESOURCEW(101));
    if (!wc.hIcon) wc.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    if (!RegisterClassW(&wc)) throw std::runtime_error("Cannot register the app window");
#if CAP_DEV
    if (!env(L"CAP_DEV_ROOT").empty()) SetTimer(events, 1, 16, nullptr);
#endif
    check(CreateCoreWebView2EnvironmentWithOptions(nullptr, profile.c_str(), nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this](HRESULT hr, ICoreWebView2Environment* web) -> HRESULT {
                try {
                    check(hr, "Cannot initialize WebView2");
                    if (!stopping) ready(web);
                } catch (const std::exception& e) { fail(e.what()); }
                return S_OK;
            }).Get()), "Install Microsoft Edge WebView2 Runtime");
}

int run(bool describe) {
    Desktop app;
    cap_packet packet{};
    app.session = cap_create(&packet);
    if (!app.session || describe) {
        fprintf(app.session ? stdout : stderr, "%s\n", packet.data ? packet.data : "Blood startup failed");
        cap_release(&packet);
        if (app.session) cap_destroy(app.session);
        return app.session ? 0 : 1;
    }
    try {
        app.config = Json::parse(packet.data);
        cap_release(&packet);
        app.start();
        MSG message;
        while (GetMessageW(&message, nullptr, 0, 0) > 0) {
#if CAP_HYBRID
            if (message.message == WM_KEYDOWN) {
                auto owner = GetAncestor(message.hwnd, GA_ROOT);
                auto window = std::find_if(app.windows.begin(), app.windows.end(),
                    [owner](auto& pair) { return owner && (pair.second->hwnd == owner || pair.second->chrome.settingsWindow == owner); });
                if (window != app.windows.end() && window->second->control_key(message)) continue;
            }
#endif
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    } catch (const std::exception& e) { app.fail(e.what()); }
    app.finish();
    return app.status;
}
} // namespace cap

int main(int argc, char** argv) {
#if CAP_DESKTOP
    if (FAILED(OleInitialize(nullptr))) return 1;
#else
    if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 1;
#endif
#if CAP_PRESENCE
    HRESULT runtime = RoInitialize(RO_INIT_SINGLETHREADED);
#endif
    int result = cap::run(argc == 2 && !strcmp(argv[1], "--capillary-describe"));
#if CAP_PRESENCE
    if (SUCCEEDED(runtime)) RoUninitialize();
#endif
#if CAP_DESKTOP
    OleUninitialize();
#else
    CoUninitialize();
#endif
    return result;
}
