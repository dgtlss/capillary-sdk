// WebView2 callbacks and Win32 operations stay on the UI thread. The single
// worker preserves Blood state and storage ordering across all windows.
void Window::message(const Json& envelope) {
#if CAP_TEST
    if (envelope.contains("testId") || envelope.contains("finish") || envelope.contains("failure")) {
        if (wide(id) == env(L"CAP_TEST_WINDOW")) test(envelope);
        return;
    }
#endif
    if (!envelope.is_object() || !envelope.contains("id") || !envelope["id"].is_number_unsigned() ||
        !envelope.contains("documentId") || !envelope["documentId"].is_string() ||
        envelope["documentId"].get_ref<const std::string&>().size() != 36) return;
    Json request = {{"id", envelope["id"]}, {"documentId", envelope["documentId"]}};
    const auto invalid = [&] { respond(request, error("invalid_argument", "Invalid command.").dump()); };
    if (!envelope.contains("line") || !envelope["line"].is_string()) return invalid();
    const auto& line = envelope["line"].get_ref<const std::string&>();
    auto split = line.find('\n');
    if (!split || split > 64 || line.size() - split - 1 > CAP_MAX_REQUEST ||
        line.find('\0') != std::string::npos) return invalid();
    std::string name = line.substr(0, split), payload = line.substr(split + 1);
#if CAP_DEV || CAP_TEST
    if (cap_diagnostic(id.c_str(), name.c_str(), payload.c_str())) {
        respond(request, ok().dump());
        return;
    }
#endif
#if CAP_COMPUTE
    if (name.rfind("cap.compute.", 0) == 0) {
        const char *key = cap_compute_name(name.c_str());
        bool allowed = false;
        for (const auto& grant : spec.at("compute")) if (key && grant == key) allowed = true;
        char *result = cap_compute_request_from(this, name.c_str(), payload.c_str(), allowed, id.c_str(), nullptr);
        respond(request, result ? std::string(result) : error("runtime", "Compute unavailable.").dump());
        free(result);
        return;
    }
#endif
    if (pending >= CAP_MAX_PENDING || !cap_reserve(&app.budget, payload.size())) {
        respond(request, error("busy", "Too many pending commands.").dump());
        return;
    }
    ++pending;
    app.send(this, CAP_INVOKE, std::move(name), std::move(payload), std::move(request));
}

void Desktop::send(Window* source, cap_kind kind, std::string name, std::string payload, Json request) {
    if (quitting || stopping) return;
    auto generation = source ? source->generation : 0;
    jobs.add([this, source, kind, generation, name = std::move(name), payload = std::move(payload),
              request = std::move(request)] {
        auto packet = cap_dispatch(session, kind, source ? source->id.c_str() : "", name.c_str(), payload.c_str());
        auto tag = packet.tag;
        std::string reply = packet.data ? std::string(packet.data, packet.size)
                                        : error("runtime", "Blood handler failed.").dump();
        cap_release(&packet);
        Json op;
        if (tag != CAP_REPLY) {
            op = Json::parse(reply);
            if (tag == CAP_BATCH) reply = op.at("reply").get<std::string>();
            if (tag == CAP_NATIVE && op.at("method").get<std::string>().find("cap.store.") == 0) {
                try {
                    auto value = store(storage, op.at("method").get<std::string>(), op.at("key").get<std::string>(),
                                       op.at("text").get<std::string>());
                    reply = value ? ok(*value).dump() : ok().dump();
                } catch (...) { reply = error("storage", "Could not access app data.").dump(); }
                tag = CAP_REPLY;
            }
#if CAP_SERVICES
            if (tag == CAP_NATIVE && op.at("service").get<bool>()) {
                if (name == "cap.http.request" || name == "cap.process.run") {
                    background.add([this, source, generation, bytes = payload.size(), request, op = std::move(op)] {
                        std::string value;
                        try { value = cap_service(*this, op).dump(); }
                        catch (...) { value = error("service", "Background operation failed.").dump(); }
                        post([this, source, generation, bytes, request, value = std::move(value)] {
                            --source->pending;
                            cap_complete(&budget, bytes);
                            if (!quitting && cap_accepts_result(CAP_INVOKE, generation, source->generation, source->hwnd != nullptr))
                                source->respond(request, value);
                        });
                    });
                    return;
                }
                try { reply = cap_service(*this, op).dump(); }
                catch (...) { reply = error("service", "The service could not complete the request.").dump(); }
                tag = CAP_REPLY;
            }
#endif
        }
        post([this, source, generation, kind, bytes = payload.size(), request, tag,
#if CAP_DESKTOP
              tick = kind == CAP_ACTIVATED && name == "background",
#endif
              reply = std::move(reply), op = std::move(op)] {
#if CAP_DESKTOP
            if (kind == CAP_ACTIVATED) cap_complete(&budget, bytes);
            if (tick) tickPending = false;
#endif
            if (kind == CAP_INVOKE) {
                --source->pending;
                cap_complete(&budget, bytes);
            }
            if (quitting) return;
            if (source && !cap_accepts_result(kind, generation, source->generation, source->hwnd != nullptr)) return;
            if (tag == CAP_NATIVE) {
                if (source && !request.is_null()) source->native(op, request);
                return;
            }
            if (source && !request.is_null()) source->respond(request, reply);
            if (tag == CAP_BATCH) apply(op.at("effects"));
        });
    });
}

void Desktop::apply(const Json& actions) {
    for (const auto& action : actions) {
        if (quitting || stopping) break;
        auto op = action.at("op").get<std::string>();
        auto target = find(action.at("window").get<std::string>());
        if (op == "event" || op == "broadcast") {
            Json message = {{"event", action.at("name")}, {"json", action.at("data")}};
            for (auto& pair : windows) {
                Window* window = pair.second.get();
                if (window->loaded && (op == "broadcast" || window == target)) window->post(message);
            }
        } else if (op == "quit") quit();
        else if (op == "open" && target) target->open();
        else if (op == "close" && target) target->close();
#if CAP_HYBRID
        else if (op == "control" && target && target->hwnd) {
            auto control = target->chrome.find(action.at("name").get<std::string>());
            if (control) control->set(action.at("data"));
        }
#endif
        else if (op == "title" && target && target->hwnd)
            SetWindowTextW(target->hwnd, wide(action.at("data").get<std::string>()).c_str());
    }
}
