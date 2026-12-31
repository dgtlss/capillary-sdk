// Shared GTK and Win32 event loop. Each platform defines Widget and implements the
// small set of widget operations below. All callbacks run on the UI thread.
#pragma once
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <map>
#include <string>
#if defined(_WIN32)
#include <json.hpp>
#else
#include <nlohmann/json.hpp>
#endif
extern "C" {
#include "runtime.h"
}

using Json = nlohmann::json;
using std::string;

struct Form;
struct Control {
    Form *form;
    string id, kind;
    Json spec;
    Widget view{}, label{};
    string accepted;
    bool updating = false;
};
struct Form {
    string id;
    Json spec;
#if defined(_WIN32)
    HWND window{};
#else
    Widget window{};
#endif
    std::map<string, Control> controls;
    unsigned generation = 0;
    bool open = false;
#if defined(_WIN32)
    std::unique_ptr<cap::hybrid::Panel> panel;
    Json rows;
    HFONT font{};
#endif
};

static void create_window(Form &);
static void present(Form &);
static void title(Form &, const string &);
static void close_window(Form &);
static void quit();
static int run_host();
static string read_widget(Control &);
static void write_widget(Control &, const string &);
#if CAP_TEST
static void act(Control &, const string &);
static void arrow(Control &, bool right);
static void enter(Control &);
#endif

static uint64_t session;
static Json config;
static std::map<string, Form> forms;
static bool quitting, dispatching;
struct Event {
    cap_kind kind;
    Form *form;
    unsigned generation;
    string name, data;
};
static std::deque<Event> pending;
static void send_event(cap_kind, Form *, const string & = "", const string & = "null");

static void build(Form &form) {
    form.generation++;
    form.open = true;
    form.controls.clear();
    create_window(form);
}

static void open_window(Form &form) {
    if (!form.open) {
        build(form);
        send_event(CAP_READY, &form);
    }
    if (form.open) present(form);
}

static void closed(Form &form) {
    if (!form.open) return;
    form.open = false;
    send_event(CAP_CLOSED, &form);
}

static void update(Control &control, const string &value) {
    control.updating = true;
    if (read_widget(control) != value) write_widget(control, value);
    control.accepted = value;
    control.updating = false;
}

static size_t row_end(const Json &controls, size_t start) {
    const auto &row = controls.at(start).at("row");
    size_t end = start + 1;
    if (row != "") while (end < controls.size() && controls.at(end).at("row") == row) ++end;
    return end;
}

static int widget_height(const Json &spec) {
    int height = spec.at("height");
    return height ? height : 144;
}

static void submit(Control &c) {
    const string target = c.spec.at("submit");
    if (c.form->open && c.spec.at("enabled").get<bool>() && !target.empty())
        send_event(CAP_CONTROL, c.form, target, Json("").dump());
}

static void changed(Control &control) {
    if (control.updating || !control.form->open || !control.spec.at("enabled").get<bool>()) return;
    string value = read_widget(control);
    if (value.size() > 4096 || value.find('\r') != string::npos ||
        (control.kind != "editor" && value.find('\n') != string::npos)) {
        update(control, control.accepted);
        return;
    }
    control.accepted = value;
    send_event(CAP_CONTROL, control.form, control.id, Json(value).dump());
}

static void apply_effects(const Json &effects) {
    for (const auto &effect : effects) {
        const string op = effect.at("op");
        if (op == "quit") { quit(); return; }
        if (op == "event" || op == "broadcast") continue;
        Form &form = forms.at(effect.at("window").get<string>());
        if (op == "open") open_window(form);
        else if (form.open) {
            if (op == "title") title(form, effect.at("data"));
            if (op == "control") update(form.controls.at(effect.at("name").get<string>()), effect.at("data"));
            if (op == "close") close_window(form);
        }
    }
}

static void send_event(cap_kind kind, Form *form, const string &name, const string &data) {
    if (quitting) return;
    pending.push_back({kind, form, form ? form->generation : 0, name, data});
    if (dispatching) return;
    dispatching = true;
    for (unsigned count = 0; !pending.empty() && !quitting; ++count) {
        if (count >= 1024) {
            std::fputs("Capillary: recursive native window effects\n", stderr);
            std::exit(1);
        }
        Event event = std::move(pending.front());
        pending.pop_front();
        auto *source = event.form;
        if (source && event.kind != CAP_CLOSED && (!source->open || event.generation != source->generation)) continue;
        auto packet = cap_dispatch(session, event.kind, source ? source->id.c_str() : "",
                                   event.name.c_str(), event.data.c_str());
        bool batch = packet.tag == CAP_BATCH;
        Json result = packet.data ? Json::parse(packet.data, nullptr, false) : Json();
        cap_release(&packet);
        const auto &reply = batch ? Json::parse(result.at("reply").get<string>(), nullptr, false) : result;
        if (!reply.is_object() || !reply.value("ok", false)) {
            std::fprintf(stderr, "Capillary: Blood handler failed (%s)\n", event.name.c_str());
#if CAP_TEST
            std::exit(1);
#endif
        } else if (batch) apply_effects(result.at("effects"));
    }
    dispatching = false;
    if (config.at("quit_on_last_close").get<bool>()) {
        for (auto &entry : forms) if (entry.second.open) return;
        if (!quitting) quit();
    }
}

static void startup() {
    for (const auto &spec : config.at("windows")) {
        const string id = spec.at("id");
        auto &form = forms[id];
        form.spec = spec;
        form.id = id;
    }
    for (auto &entry : forms) if (entry.second.spec.at("visible").get<bool>()) build(entry.second);
    send_event(CAP_STARTED, nullptr);
    for (const auto &spec : config.at("windows")) {
        auto &form = forms.at(spec.at("id").get<string>());
        if (form.open && spec.at("visible").get<bool>() && form.generation == 1) {
            send_event(CAP_READY, &form);
            if (form.open) present(form);
        }
    }
}

#if CAP_TEST
static std::chrono::steady_clock::time_point started;

static void smoke() {
    auto &form = forms.at(std::getenv("CAP_TEST_WINDOW"));
    if (!form.open) open_window(form);
    auto elapsed = std::chrono::steady_clock::now() - started;
    double ready = std::chrono::duration<double, std::milli>(elapsed).count();
    auto dir = std::filesystem::u8path(std::getenv("CAP_TEST_DIR"));
    std::ifstream input(dir / "steps.json");
    Json steps = input ? Json::parse(input) : Json::array({Json::object()});
    Json states = Json::array();
    for (const auto &step : steps) {
        if (step.contains("control")) {
            auto &control = form.controls.at(step.at("control").get<string>());
            if (!control.spec.at("enabled").get<bool>() || control.kind == "label" || control.kind == "progress" ||
                control.kind == "memo" || control.kind == "heading") std::exit(1);
            if (step.value("key", "") == "enter") {
                if (control.spec.at("submit") == "") std::exit(1);
                enter(control);
            } else if (step.contains("key")) {
                if (control.kind != "slider") std::exit(1);
                arrow(control, step.at("key") == "right");
            } else act(control, step.at("value"));
        }
        if (!form.open || quitting) std::exit(1);
        Json values = Json::object();
        for (auto &entry : form.controls) values[entry.first] = read_widget(entry.second);
        states.push_back(std::move(values));
    }
    std::ofstream(dir / "result.json") << Json{{"readyMs", ready}, {"states", std::move(states)}}.dump();
    quit();
}
#endif

int main(int argc, char **argv) {
#if CAP_TEST
    started = std::chrono::steady_clock::now();
#endif
    cap_packet spec;
    session = cap_create(&spec);
    if (!session) {
        std::fprintf(stderr, "Capillary: %s\n", spec.data ? spec.data : "could not start Blood");
        cap_release(&spec);
        return 1;
    }
    bool describe = argc == 2 && !std::strcmp(argv[1], "--capillary-describe");
    if (describe) std::puts(spec.data);
    else config = Json::parse(spec.data);
    cap_release(&spec);
    int status = 0;
    if (!describe) {
#if CAP_TEST
        if (!std::getenv("CAP_TEST_WINDOW") || !std::getenv("CAP_TEST_DIR")) {
            std::fputs("Run this test executable with capillary smoke.\n", stderr);
            cap_destroy(session);
            return 1;
        }
#endif
        status = run_host();
        auto packet = cap_dispatch(session, CAP_QUITTING, "", "", "null");
        cap_release(&packet);
    }
    cap_destroy(session);
    return status;
}
