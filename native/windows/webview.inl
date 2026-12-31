#if CAP_BUFFERS
#include "buffer.h"
#endif

std::string asset_path(std::string_view uri) {
    if (uri.substr(0, origin.size()) != origin) return {};
    uri.remove_prefix(origin.size());
    uri = uri.substr(0, uri.find_first_of("?#"));
    if (uri.size() > 3072) return {};
    std::string path;
    for (size_t i = 0; i < uri.size(); ++i) {
        if (uri[i] != '%') { path += uri[i]; continue; }
        if (i + 2 >= uri.size() || !isxdigit((unsigned char)uri[i+1]) || !isxdigit((unsigned char)uri[i+2])) return {};
        int byte = std::stoi(std::string(uri.substr(i + 1, 2)), nullptr, 16);
        if (!byte || byte == '/' || byte == '\\') return {};
        path += char(byte);
        i += 2;
    }
    return path;
}

struct AssetRequest {
    ComPtr<ICoreWebView2WebResourceRequestedEventArgs> args;
    ComPtr<ICoreWebView2Deferral> deferral;
#if CAP_BUFFERS
    std::unique_ptr<cap_buffer, decltype(&cap_buffer_close)> binary{nullptr, cap_buffer_close};
#endif
};

void Window::assets(ICoreWebView2WebResourceRequestedEventArgs* args) {
    ComPtr<ICoreWebView2WebResourceRequest> request;
    check(args->get_Request(&request), "Web request");
    Text uri, method;
    check(request->get_Uri(&uri.value), "Request URL");
    check(request->get_Method(&method.value), "Request method");
    auto path = method.str() == "GET" ? asset_path(uri.str()) : "";
    auto pending = std::make_shared<AssetRequest>();
    pending->args = args;
    check(args->GetDeferral(&pending->deferral), "Deferring web response");
    // Only the UI thread touches the COM objects. Open the file relative to
    // the packaged web root and never pass a missing request to the network.
    app.jobs.add([this, pending, path] {
        std::optional<std::string> bytes;
#if CAP_BUFFERS
        if (path.rfind(CAP_BUFFER_PREFIX, 0) == 0) {
            pending->binary.reset(cap_buffer_open(nullptr, id.c_str(), path.c_str()));
        } else
#endif
        if (!path.empty()) {
            try { bytes = read_asset(app.root, path); }
            catch (const std::exception&) {}
        }
        app.post([this, pending, path, bytes = std::move(bytes)] {
            std::string headers = "Content-Security-Policy: " CAP_CSP "\r\n"
                "X-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\n"
                "Referrer-Policy: no-referrer\r\nContent-Type: ";
            std::string type = bytes ? mime(path) : "text/plain";
            ComPtr<IStream> stream;
#if CAP_BUFFERS
            if (auto reader = pending->binary.get()) {
                type = "application/octet-stream";
                stream.Attach(SHCreateMemStream(reader->data, UINT(reader->size)));
            }
#endif
            if (bytes) stream.Attach(SHCreateMemStream(reinterpret_cast<const BYTE*>(bytes->data()), UINT(bytes->size())));
            headers += type;
            if (type.find("text/") == 0) headers += "; charset=utf-8";
            ComPtr<ICoreWebView2WebResourceResponse> response;
            HRESULT hr = app.environment->CreateWebResourceResponse(stream.Get(), stream ? 200 : 404,
                stream ? L"OK" : L"Not Found", wide(headers).c_str(), &response);
            if (SUCCEEDED(hr)) hr = pending->args->put_Response(response.Get());
            pending->deferral->Complete();
            if (FAILED(hr) && hwnd) app.fail("Could not serve local content.");
        });
    });
}

void Window::navigate() {
    Json meta = {{"window", id}, {"app", app.metadata}};
    std::string source = app.installer + "\n(" + meta.dump() + ");";
    auto current = generation;
    check(view->AddScriptToExecuteOnDocumentCreated(wide(source).c_str(),
        Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
            [this, current](HRESULT hr, LPCWSTR) -> HRESULT {
                if (current != generation || !view) return S_OK;
                if (FAILED(hr) || FAILED(view->Navigate(wide(url).c_str()))) app.fail("Could not load " + url);
                return S_OK;
            }).Get()), "Installing the renderer SDK");
}

void Window::attach(ICoreWebView2Controller* control) {
    controller = control;
    check(controller->get_CoreWebView2(&view), "Getting WebView2");
    resize();
    ComPtr<ICoreWebView2_22> web;
    check(view.As(&web), "Update the WebView2 Evergreen Runtime");
    ComPtr<ICoreWebView2Settings> settings;
    check(view->get_Settings(&settings), "WebView2 settings");
    check(settings->put_AreDevToolsEnabled(CAP_DEV), "Developer tools");
    check(settings->put_AreHostObjectsAllowed(FALSE), "Host objects");
#if CAP_DESKTOP
    install_context_menu(*this, web.Get(), settings.Get());
#else
    check(settings->put_AreDefaultContextMenusEnabled(FALSE), "Context menus");
#endif
    check(settings->put_AreDefaultScriptDialogsEnabled(FALSE), "Script dialogs");
    settings->put_IsStatusBarEnabled(FALSE);
    ComPtr<ICoreWebView2Settings4> options;
    check(settings.As(&options), "Browser options");
    options->put_AreBrowserAcceleratorKeysEnabled(FALSE);
    options->put_IsGeneralAutofillEnabled(FALSE);
    options->put_IsPasswordAutosaveEnabled(FALSE);
    ComPtr<ICoreWebView2Controller4> controller4;
#if CAP_DESKTOP
    check(controller.As(&controller4), "WebView2 drop policy");
    check(controller4->put_AllowExternalDrop(FALSE), "Disable browser file drops");
#else
    if (SUCCEEDED(controller.As(&controller4))) controller4->put_AllowExternalDrop(FALSE);
#endif
#if CAP_TEST
    ComPtr<ICoreWebView2Profile> profile;
    check(web->get_Profile(&profile), "WebView profile");
    auto appearance = env(L"CAP_TEST_APPEARANCE");
    profile->put_PreferredColorScheme(appearance == L"light" ? COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT :
        appearance == L"dark" ? COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK : COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO);
#endif
    EventRegistrationToken token{};
#if CAP_HYBRID
    check(controller->add_MoveFocusRequested(Callback<ICoreWebView2MoveFocusRequestedEventHandler>(
        [this](ICoreWebView2Controller* sender, ICoreWebView2MoveFocusRequestedEventArgs* args) -> HRESULT {
            COREWEBVIEW2_MOVE_FOCUS_REASON reason;
            if (sender == controller.Get() && hwnd && SUCCEEDED(args->get_Reason(&reason)) &&
                reason != COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC &&
                chrome.focus(nullptr, reason == COREWEBVIEW2_MOVE_FOCUS_REASON_PREVIOUS))
                return args->put_Handled(TRUE);
            return S_OK;
        }).Get(), &token), "Native keyboard navigation");
#endif
    check(web->AddWebResourceRequestedFilterWithRequestSourceKinds(L"*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
        COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL), "Local request filter");
    check(view->add_WebResourceRequested(Callback<ICoreWebView2WebResourceRequestedEventHandler>(
        [this](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
            try { assets(args); }
            catch (const std::exception& e) { app.fail(e.what()); }
            return S_OK;
        }).Get(), &token), "Local content handler");
    check(view->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
        [this](ICoreWebView2* sender, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
            Text uri;
            if (sender != view.Get() || FAILED(args->get_Uri(&uri.value)) || !trusted(uri.str()))
                return args->put_Cancel(TRUE);
#if CAP_PRESENCE
            if (app.presence.owner == hwnd) app.presence.cancel();
#endif
            if (picker.joinable()) cancelPicker = true;
            if (messagePanel) PostMessageW(messagePanel, WM_CLOSE, 0, 0);
#if CAP_COMPUTE
            cap_compute_forget(this);
#endif
            ++generation;
            loaded = false;
            return S_OK;
        }).Get(), &token), "Top-level navigation policy");
    check(view->add_FrameNavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
        [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
            return args->put_Cancel(TRUE);
        }).Get(), &token), "Frame policy");
    check(view->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
        [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
            return args->put_Handled(TRUE);
        }).Get(), &token), "Popup policy");
    check(web->add_DownloadStarting(Callback<ICoreWebView2DownloadStartingEventHandler>(
        [](ICoreWebView2*, ICoreWebView2DownloadStartingEventArgs* args) -> HRESULT {
            return args->put_Cancel(TRUE);
        }).Get(), &token), "Download policy");
    check(web->add_LaunchingExternalUriScheme(Callback<ICoreWebView2LaunchingExternalUriSchemeEventHandler>(
        [](ICoreWebView2*, ICoreWebView2LaunchingExternalUriSchemeEventArgs* args) -> HRESULT {
            return args->put_Cancel(TRUE);
        }).Get(), &token), "External URL policy");
    check(view->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>(
        [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
            return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
        }).Get(), &token), "Permission policy");
    check(controller->add_AcceleratorKeyPressed(Callback<ICoreWebView2AcceleratorKeyPressedEventHandler>(
        [this](ICoreWebView2Controller*, ICoreWebView2AcceleratorKeyPressedEventArgs* args) -> HRESULT {
            COREWEBVIEW2_KEY_EVENT_KIND kind;
            UINT key;
            if (FAILED(args->get_KeyEventKind(&kind)) || kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN ||
                FAILED(args->get_VirtualKey(&key))) return S_OK;
#if CAP_DEV
            if (key == VK_F12) {
                app.post([this] { if (view) view->OpenDevToolsWindow(); });
                return args->put_Handled(TRUE);
            }
#endif
            if ((GetKeyState(VK_CONTROL) & 0x8000) &&
                !(GetKeyState(VK_MENU) & 0x8000) && shortcut(key, (GetKeyState(VK_SHIFT) & 0x8000) != 0))
                return args->put_Handled(TRUE);
            return S_OK;
        }).Get(), &token), "Menu shortcuts");
    check(view->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
        [this](ICoreWebView2* sender, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
            Text uri, current, body;
            if (sender != view.Get() || FAILED(args->get_Source(&uri.value)) || !trusted(uri.str()) ||
                FAILED(sender->get_Source(&current.value)) || !trusted(current.str()) ||
                FAILED(args->get_WebMessageAsJson(&body.value)) || wcslen(body.value) > 2 * CAP_MAX_REQUEST + 1024)
                return S_OK;
            try {
                auto data = Json::parse(body.str(), nullptr, false);
                if (data.is_object()) message(data);
            } catch (const std::exception& e) { app.fail(e.what()); }
            return S_OK;
        }).Get(), &token), "Renderer bridge");
    check(view->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
        [this](ICoreWebView2* sender, ICoreWebView2NavigationCompletedEventArgs* args) -> HRESULT {
            if (sender != view.Get()) return S_OK;
            BOOL success = FALSE;
            args->get_IsSuccess(&success);
            if (!success) {
                COREWEBVIEW2_WEB_ERROR_STATUS reason{};
                args->get_WebErrorStatus(&reason);
                if (reason != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED)
                    app.fail("Navigation failed in " + id + " (" + std::to_string(int(reason)) + ")");
                return S_OK;
            }
            Text uri;
            if (FAILED(sender->get_Source(&uri.value)) || !trusted(uri.str())) return S_OK;
            loaded = true;
            app.send(this, CAP_READY);
#if CAP_DEV
            if (!pendingUpdate.empty()) {
                post({{"hot", pendingUpdate}});
                pendingUpdate.clear();
            }
#endif
#if CAP_TEST
            try { smoke(); } catch (const std::exception& e) { app.fail(e.what()); }
#endif
            return S_OK;
        }).Get(), &token), "Document readiness");
    check(view->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
        [this](ICoreWebView2* sender, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
            COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
            args->get_ProcessFailedKind(&kind);
            if (sender != view.Get()) return S_OK;
            if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) app.fail("WebView2 exited.");
            if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) {
                loaded = false;
                if (retried || FAILED(sender->Reload())) app.fail("Renderer stopped in " + id);
                retried = true;
            }
            return S_OK;
        }).Get(), &token), "Process events");
    // WebView2 has no file chooser delegate. Suppress HTML file input panels
    // in the engine before navigation. Native dialogs still need a Blood grant.
    check(view->CallDevToolsProtocolMethod(L"Page.setInterceptFileChooserDialog", L"{\"enabled\":true}",
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [this, current = generation](HRESULT hr, LPCWSTR) -> HRESULT {
                if (current != generation || !view) return S_OK;
                try { check(hr, "File chooser policy"); navigate(); }
                catch (const std::exception& e) { app.fail(e.what()); }
                return S_OK;
            }).Get()), "Installing file chooser policy");
    if (GetActiveWindow() == hwnd
#if CAP_HYBRID
        && !chrome.find(GetFocus())
#endif
    ) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
}
