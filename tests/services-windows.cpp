// The SQLite tests also run on macOS using the system SQLite library.
#include <json.hpp>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <random>
#include "../native/files.h"
#ifdef _WIN32
#if !CAP_TEST || !CAP_SERVICES
#error Build service checks with CAP_TEST=1 and CAP_SERVICES=1
#endif
#include <windows.h>
#include "../native/runtime.h"
#include "../native/windows/files.hpp"
namespace cap {
using Json = nlohmann::json;
using Path = std::filesystem::path;
struct Desktop { Json metadata; Path storage; };
Json ok(Json value) { return {{"ok", true}, {"value", std::move(value)}}; }
Json error(const char* code, const char*) { return {{"ok", false}, {"code", code}}; }
#include "../native/windows/services.inl"
}
#else
#include <sqlite3.h>
#define SQLITE_CALLBACK
#include "../native/windows/services_sqlite.inl"
#endif

namespace fs = std::filesystem;
using Json = nlohmann::json;
#define CHECK(condition) do { if (!(condition)) throw std::runtime_error(\
    "Failed at line " + std::to_string(__LINE__) + ": " #condition); } while (false)

struct Sandbox {
    fs::path root = fs::temp_directory_path() / ("cap-services-" + std::to_string(std::random_device{}()));
    fs::path helper;
    Sandbox() { CHECK(fs::create_directory(root)); }
    ~Sandbox() {
        std::error_code ec;
        if (!helper.empty()) fs::remove(helper, ec);
        fs::remove_all(root, ec);
    }
};

#ifdef _WIN32
static cap::Desktop app;
static Json call(const std::string& method, const Json& args, bool success = true) {
    auto result = cap::cap_service(app, {{"method", method}, {"text", args.dump()}});
    if (result.at("ok") != success)
        throw std::runtime_error("Unexpected " + method + " result: " + result.dump().substr(0, 200));
    return success ? result.at("value") : nullptr;
}
#endif

static void database(const fs::path& root) {
    auto query = [&](std::string sql, Json params = Json::array(), bool success = true) -> Json {
        Json args = {{"sql", sql}, {"params", params}};
#ifdef _WIN32
        return call("cap.sqlite.query", args, success);
#else
        Json rows;
        try { rows = cap::services::query((root / "Data.sqlite").string(), args); }
        catch (const std::exception&) { if (success) throw; return nullptr; }
        CHECK(success);
        return rows;
#endif
    };
    CHECK(query("CREATE TABLE notes (text, price, active, missing)") == Json::array());
    std::string text = "café'; DROP TABLE notes; --";
    query("INSERT INTO notes VALUES (?, ?, ?, ?)", {text, 1.25, true, nullptr});
    query("DELETE FROM notes; INSERT INTO notes VALUES(1,2,3,4)", Json::array(), false);
    Json expected = {{{"text", text}, {"price", 1.25}, {"active", 1}, {"missing", nullptr}}};
    CHECK(query("SELECT * FROM notes; ") == expected);
    for (auto sql : {"SELECT 1; SELECT 2", "SELECT ?", "ATTACH DATABASE ':memory:' AS db",
                     "PRAGMA user_version", "SELECT randomblob(2)", "SELECT 1 AS x, 2 AS x",
                     "SELECT 1e999", "SELECT load_extension('other')", "BEGIN", "SELECT zeroblob(2000000)"})
        query(sql, Json::array(), false);
    query(std::string("SELECT 1\0; SELECT 2", 19), Json::array(), false);
    query("SELECT ?", Json::array({Json::array()}), false);
    query("SELECT 1", {1}, false);
    auto outside = root / "copy.db";
    query("VACUUM INTO ?", {outside.u8string()}, false);
    CHECK(!fs::exists(outside));
}

#ifdef _WIN32
static int helper_main() {
    Json input;
    std::cin >> input;
    if (input == "exit") return 7;
    if (input == "sleep") Sleep(20000);
    if (input == "large") std::cout << std::string(CAP_TEXT_LIMIT + 1, 'x');
    else if (input == "bad") std::cout << "not JSON";
    else std::cout << input.dump();
    return 0;
}

static void checks(const fs::path& exe, Sandbox& box) {
    auto& metadata = app.metadata;
    app.storage = box.root / "Store";
    metadata = {{"id", "dev.test.services"}};
    call("cap.fs.list", {{"path", ""}}, false);
    metadata["services"] = {{"fs", 1}, {"secure", "true"}};
    call("cap.fs.list", {{"path", ""}}, false);
    call("cap.secure.get", {{"key", "token"}}, false);

    auto name = box.root.filename().string();
    metadata["services"] = {{"fs", true}, {"secure", true}, {"sqlite", true},
        {"http", {"allowed.test"}}, {"process", {name, name + ".exe", "../helper", exe.filename().string()}}};
    call("cap.fs.unknown", {{"path", ""}}, false);
    CHECK(cap::cap_service(app, {{"method", "cap.fs.list"}, {"text", "[]"}}).at("ok") == false);
    Json file = {{"path", "docs/café.txt"}, {"text", "hello 🌍"}};
    CHECK(call("cap.fs.read", file).is_null());
    CHECK(call("cap.fs.write", file).is_null());
    CHECK(call("cap.fs.read", file) == file["text"]);
    file["text"] = "replacement";
    CHECK(call("cap.fs.write", file).is_null());
    CHECK(call("cap.fs.read", file) == file["text"]);
    CHECK(call("cap.fs.stat", file) > 1600000000000LL);
    CHECK(call("cap.fs.list", {{"path", ""}}) == Json::array({"docs"}));
    CHECK(call("cap.fs.list", {{"path", "docs"}}) == Json::array({"café.txt"}));
    for (auto invalid : {"../escape", "a/../b", "a//b", "a/./b", "x\\b", "C:/x", "a:stream", "NUL.txt", "/x"})
        call("cap.fs.write", {{"path", invalid}, {"text", "bad"}}, false);
    auto root = box.root / "dev.test.services/Files";
    auto target = root / L"docs/café.txt";
    std::error_code ec;
    fs::create_symlink(target, root / "alias", ec);
    if (ec) fs::create_hard_link(target, root / "alias");
    for (auto method : {"cap.fs.write", "cap.fs.stat", "cap.fs.read", "cap.fs.remove"})
        call(method, {{"path", "alias"}, {"text", "bad"}}, false);
    CHECK(fs::remove(root / "alias"));
    fs::create_directory_symlink(root / "docs", root / "link", ec);
    if (!ec) {
        call("cap.fs.list", {{"path", "link"}}, false);
        call("cap.fs.write", {{"path", "link/bad"}, {"text", "bad"}}, false);
        CHECK(fs::remove(root / "link"));
    }
    CHECK(call("cap.fs.read", file) == file["text"]);
    call("cap.fs.remove", file);
    CHECK(call("cap.fs.stat", file).is_null());
    call("cap.fs.remove", file);

    database(box.root);
    Json item = {{"key", "token"}, {"value", "abc"}};
    CHECK(call("cap.secure.get", item).is_null());
    call("cap.secure.set", item);
    metadata["id"] = "dev.test.other";
    CHECK(call("cap.secure.get", item).is_null());
    call("cap.sqlite.query", {{"sql", "SELECT * FROM notes"}}, false);
    metadata["id"] = "dev.test.services";
    CHECK(call("cap.secure.get", item) == "abc");
    CHECK(call("cap.secure.get", {{"key", "TOKEN"}}).is_null());
    call("cap.secure.remove", item);
    CHECK(call("cap.secure.get", item).is_null());
    for (auto url : {"http://allowed.test", "https://user@allowed.test", "https://allowed.test@host.test",
                     "https://allowed.test.evil", "https://sub.allowed.test", "https://allowed.test:65536",
                     "https://allowed.test\\@evil", "https://allowed.test\r\nInjected: x"})
        call("cap.http.request", {{"method", "GET"}, {"url", url}}, false);
    call("cap.http.request", {{"method", "DELETE"}, {"url", "https://allowed.test"}}, false);

    auto helper = exe.parent_path() / (name + ".exe");
    CHECK(fs::copy_file(exe, helper));
    box.helper = helper;
    for (auto bad : {std::string("unknown"), std::string("../helper"), exe.filename().string()})
        call("cap.process.run", {{"name", bad}, {"input", 1}}, false);
    Json input = {{"hello", "world"}, {"text", std::string(500000, 'x')}};
    CHECK(call("cap.process.run", {{"name", name}, {"input", input}}) == input);
    CHECK(call("cap.process.run", {{"name", name + ".exe"}, {"input", nullptr}}).is_null());
    for (auto bad : {"exit", "bad", "large", "sleep"})
        call("cap.process.run", {{"name", name}, {"input", bad}}, false);
}
#endif

int main(int, char**) {
    try {
#ifdef _WIN32
        wchar_t module[32768];
        CHECK(GetModuleFileNameW(nullptr, module, 32768));
        fs::path exe(module);
        if (exe.filename().string().find("cap-services-") == 0) return helper_main();
        Sandbox box;
        checks(exe, box);
        std::puts("Windows service checks passed.");
#else
        Sandbox box;
        database(box.root);
        std::puts("Portable SQLite checks passed.");
#endif
        return 0;
    } catch (const std::exception& e) {
        std::fprintf(stderr, "%s\n", e.what());
        return 1;
    }
}
