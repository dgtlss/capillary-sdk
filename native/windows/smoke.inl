// This entire driver is absent from release and development executables.
void Window::smoke() {
    if (app.ran || wide(id) != env(L"CAP_TEST_WINDOW")) return;
    app.ran = true;
    readyMs = std::chrono::duration<double, std::milli>(Clock::now() - app.launched).count();
    auto code = "(async () => {\n"s + contents(Path(env(L"CAP_TEST_SCRIPT"))) + R"JS(
    })().then(result => window.chrome.webview.postMessage({finish: result ?? null}))
        .catch(e => window.chrome.webview.postMessage({failure: String(e) + "\n" + (e.stack || "")}));
    )JS";
    // Promise rejections go through the driver. Report parse errors here,
    // before the driver has had a chance to install those handlers.
    ComPtr<ICoreWebView2_21> web;
    check(view.As(&web), "Test script interface");
    check(web->ExecuteScriptWithResult(wide(code).c_str(),
        Callback<ICoreWebView2ExecuteScriptWithResultCompletedHandler>(
            [this](HRESULT hr, ICoreWebView2ExecuteScriptResult* result) -> HRESULT {
                BOOL success = FALSE;
                if (FAILED(hr) || !result || FAILED(result->get_Succeeded(&success))) {
                    app.fail("Could not execute the smoke script.");
                } else if (!success) {
                    ComPtr<ICoreWebView2ScriptException> exception;
                    Text detail;
                    if (SUCCEEDED(result->get_Exception(&exception)) && exception)
                        exception->get_Message(&detail.value);
                    app.fail("Smoke script failed: " + detail.str());
                }
                return S_OK;
            }).Get()), "Starting smoke script");
}

void Window::report(Json result) {
    Json ids = Json::array();
    for (const auto& pair : app.windows) if (pair.second->hwnd) ids.push_back(pair.first);
    Json report = {{"platform", "windows"}, {"readyMs", readyMs}, {"windows", ids}, {"result", result}};
    std::ofstream output(Path(env(L"CAP_TEST_DIR")) / L"result.json", std::ios::binary);
    output << report.dump();
    output.close();
    if (!output) throw std::runtime_error("Cannot write smoke report");
    auto snapshot = env(L"CAP_TEST_SNAPSHOT");
    if (snapshot.empty()) { app.quit(); return; }
    ComPtr<IStream> stream;
    check(SHCreateStreamOnFileEx(snapshot.c_str(), STGM_CREATE | STGM_WRITE | STGM_SHARE_EXCLUSIVE,
        FILE_ATTRIBUTE_NORMAL, TRUE, nullptr, &stream), "Creating snapshot");
    check(view->CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, stream.Get(),
        Callback<ICoreWebView2CapturePreviewCompletedHandler>([this, stream](HRESULT hr) -> HRESULT {
            if (FAILED(hr)) app.fail("Could not save the webview snapshot.");
            else app.quit();
            return S_OK;
        }).Get()), "Capturing snapshot");
}

void Window::test(const Json& command) {
    if (command.contains("failure")) { app.fail(command.at("failure").get<std::string>()); return; }
    if (command.contains("finish")) { report(command.at("finish")); return; }
    Json testId = command.at("testId");
    auto args = command.at("args").get<std::vector<std::string>>();
    if (args.empty() || args.size() != (args[0] == "control" ? 4 : 3))
        throw std::runtime_error("Invalid smoke arguments");
    const auto method = args[0], name = args[1], selector = args[2];
    auto self = generation;
    auto reply = [this, testId, self](std::string value, std::string problem = "") {
        if (generation == self) post({{"testId", testId}, {"value", value}, {"error", problem}});
    };
    // Closing a WebView2 controller from inside its own event handler can
    // deadlock. Drive buttons and native panels from the dispatch window.
    app.post([this, method, name, selector, reply, input = args.size() == 4 ? args[3] : ""] {
        if (method == "shortcut") {
            if (name.size() == 1 && shortcut(toupper(name[0]), selector == "shift")) reply("");
            else reply("", "Shortcut not handled.");
            return;
        }
        if (method == "menu") {
            UINT cmd = commandBase;
            for (const auto& item : app.config.at("menu")) {
                if (item.at("id") == name) {
                    SendMessageW(hwnd, WM_COMMAND, cmd, 0);
                    reply("");
                    return;
                }
                ++cmd;
            }
            reply("", "Unknown menu item.");
            return;
        }
        Window* target = app.find(name);
        if (!target || !target->hwnd || !target->loaded) { reply("", "Window is not ready."); return; }
#if CAP_HYBRID
        if (method == "control" || method == "controlValue") {
            auto control = target->chrome.find(selector);
            if (!control) reply("", "Unknown native control.");
            else if (method == "controlValue") reply(control->value());
            else if (!control->act(input)) reply("", "Disabled control or invalid value.");
            else reply("");
            return;
        }
#endif
        if (method == "title") {
            wchar_t title[512]{};
            GetWindowTextW(target->hwnd, title, 512);
            reply(utf8(title));
        } else if (method == "size") {
            RECT bounds{};
            target->controller->get_Bounds(&bounds);
            int dpi = GetDpiForWindow(target->hwnd);
            reply(Json({{"width", MulDiv(bounds.right - bounds.left, 96, dpi)},
                        {"height", MulDiv(bounds.bottom - bounds.top, 96, dpi)}}).dump());
        } else if (method == "close" && target != this) {
            target->close();
            reply("");
        } else if (method == "useTestFile") {
            target->testFile = true;
            reply("");
        } else if (method == "cancelDialog") {
            bool active = target->picker.joinable();
            if (active) target->cancelPicker = true;
            reply(active ? "1" : "0");
        } else if (method == "answer") {
            bool active = target->messagePanel != nullptr;
            if (active) SendMessageW(target->messagePanel, TDM_CLICK_BUTTON, selector == "accept" ? acceptId : IDCANCEL, 0);
            reply(active ? "1" : "0");
        } else if (method == "click" || method == "read") {
            std::string code = "(()=>{const el=document.querySelector(" + Json(selector).dump() + ");"
                               "if(!el)return null;";
            code += method == "click" ? "el.click();return '';})()" : "return String(el.value ?? el.textContent);})()";
            HRESULT hr = target->view->ExecuteScript(wide(code).c_str(),
                Callback<ICoreWebView2ExecuteScriptCompletedHandler>(
                    [reply](HRESULT result, LPCWSTR body) -> HRESULT {
                        auto value = SUCCEEDED(result) && body ? Json::parse(utf8(body), nullptr, false) : Json();
                        if (!value.is_string()) reply("", "Could not read the requested element.");
                        else reply(value.get<std::string>());
                        return S_OK;
                    }).Get());
            if (FAILED(hr)) reply("", "Window closed.");
        } else reply("", "Unknown smoke command.");
    });
}
