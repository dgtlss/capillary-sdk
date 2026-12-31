#include "../native/windows/files.hpp"
#include "../native/files.h"
#include <windows.h>
#include <winioctl.h>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <random>
#include <stdexcept>
#include <system_error>

namespace fs = std::filesystem;
using namespace std::string_view_literals;

#define CHECK(condition) do { if (!(condition)) throw std::runtime_error(\
    "Check failed at line " + std::to_string(__LINE__) + ": " #condition); } while (false)

template<class F>
bool rejected(F operation) {
    try { operation(); }
    catch (const std::exception&) { return true; }
    return false;
}

struct Sandbox {
    fs::path root = fs::temp_directory_path() / ("capillary-files-" + std::to_string(std::random_device{}()));
    Sandbox() { CHECK(fs::create_directory(root)); }
    ~Sandbox() {
        std::error_code ignored;
        fs::remove_all(root, ignored);
    }
};

void put(const fs::path& path, std::string_view data) {
    std::ofstream stream(path, std::ios::binary);
    stream.write(data.data(), static_cast<std::streamsize>(data.size()));
    stream.close();
    CHECK(stream);
}

// A directory junction exercises reparse-point rejection even on a runner
// without Developer Mode or the symbolic link privilege.
void junction(const fs::path& link, const fs::path& target) {
    const auto substitute = L"\\??\\" + target.native();
    struct MountPoint {
        DWORD tag;
        WORD bytes, reserved;
        WORD substitute_offset, substitute_length, print_offset, print_length;
        wchar_t names[4096];
    } point{};
    CHECK(substitute.size() + target.native().size() + 2 <= 4096);
    point.tag = IO_REPARSE_TAG_MOUNT_POINT;
    point.substitute_length = static_cast<WORD>(substitute.size() * sizeof(wchar_t));
    point.print_offset = static_cast<WORD>(point.substitute_length + sizeof(wchar_t));
    point.print_length = static_cast<WORD>(target.native().size() * sizeof(wchar_t));
    point.bytes = static_cast<WORD>(8 + point.print_offset + point.print_length + sizeof(wchar_t));
    std::memcpy(point.names, substitute.data(), point.substitute_length);
    std::memcpy(point.names + substitute.size() + 1, target.c_str(), point.print_length);
    CHECK(fs::create_directory(link));
    HANDLE h = CreateFileW(link.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING,
                           FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    CHECK(h != INVALID_HANDLE_VALUE);
    DWORD returned;
    BOOL ok = DeviceIoControl(h, FSCTL_SET_REPARSE_POINT, &point, 8 + point.bytes,
                              nullptr, 0, &returned, nullptr);
    CloseHandle(h);
    CHECK(ok);
    CHECK(fs::equivalent(link, target));
}

void conversions() {
    CHECK(cap::wide("").empty() && cap::utf8(L"").empty());
    CHECK(cap::wide("café 日本 🍂") == L"café 日本 🍂");
    CHECK(cap::utf8(L"café 日本 🍂") == "café 日本 🍂");
    CHECK(cap::utf8(cap::wide("a\0b"sv)) == "a\0b"sv);
    for (auto bad : {"\xc0\x80", "\xe0\x80", "\xed\xa0\x80", "\xf4\x90\x80\x80"})
        CHECK(rejected([&] { cap::wide(bad); }));
    CHECK(rejected([] { cap::utf8(std::wstring(1, 0xd800)); }));
    CHECK(cap::mime("main.MJS") == "text/javascript"sv);
    CHECK(cap::mime("icon.Svg") == "image/svg+xml"sv);
    CHECK(cap::mime("app.wasm") == "application/wasm"sv);
    CHECK(cap::mime("assets.js/file") == "application/octet-stream"sv);
    CHECK(cap::mime("no-extension") == "application/octet-stream"sv);
}

void assets(const fs::path& root) {
    auto web = root / "web";
    fs::create_directories(web / "sub");
    put(web / "sub/a.js", "ok");
    put(web / ".hidden", "private");
    put(web / L"café.png", "\x00\xff"sv);
    CHECK(cap::read_asset(web, "sub/a.js") == "ok");
    CHECK(cap::read_asset(web, "café.png") == "\x00\xff"sv);
    for (auto bad : {"", "../web/sub/a.js", "./sub/a.js", "/sub/a.js", "sub//a.js", "sub/",
                     "sub", "sub/../sub/a.js", ".hidden", "sub/a.js?x", "sub/a.js#x", "sub/%2e%2e/a.js",
                     "sub\\a.js", "sub/a.js.", "sub/a.js ", "sub/a.js::$DATA", "sub/a.js:stream",
                     "C:/web/sub/a.js", "//server/share/a.js", "sub/a.js\x7f", "sub/\xff"})
        CHECK(rejected([&] { cap::read_asset(web, bad); }));
    CHECK(rejected([&] { cap::read_asset(web, "sub/a.js\0extra"sv); }));
    CHECK(rejected([&] { cap::read_asset(web, std::string(256, 'a')); }));
    CHECK(rejected([&] { cap::read_asset(web, std::string(1025, 'a')); }));
    put(web / "large", "");
    fs::resize_file(web / "large", CAP_ASSET_LIMIT);
    CHECK(cap::read_asset(web, "large").size() == CAP_ASSET_LIMIT);
    fs::resize_file(web / "large", CAP_ASSET_LIMIT + 1);
    CHECK(rejected([&] { cap::read_asset(web, "large"); }));
}

void documents(const fs::path& root) {
    auto file = root / L"日 #100%.txt";
    cap::write_text(file, "");
    CHECK(cap::read_text(file).empty());
    // An atomic replacement must leave any other link to the old file intact.
    auto original = root / "original.txt";
    fs::create_hard_link(file, original);
    const std::string large(CAP_TEXT_LIMIT, 'x');
    cap::write_text(file, large);
    CHECK(cap::read_text(file) == large);
    CHECK(cap::read_text(original).empty());
    CHECK(rejected([&] { cap::write_text(file, large + "x"); }));
    CHECK(rejected([&] { cap::write_text(file, "a\0b"sv); }));
    CHECK(rejected([&] { cap::write_text(file, "\xff"); }));
    CHECK(cap::read_text(file) == large);
    fs::resize_file(file, CAP_TEXT_LIMIT + 1);
    CHECK(rejected([&] { cap::read_text(file); }));
    put(file, "a\0b"sv);
    CHECK(rejected([&] { cap::read_text(file); }));
    put(file, "\x80");
    CHECK(rejected([&] { cap::read_text(file); }));
    cap::write_text(file, "🎨\r\n");
    CHECK(cap::read_text(file) == "🎨\r\n");
    CHECK(rejected([&] { cap::read_text(root); }));
    CHECK(rejected([&] { cap::write_text(root, "bad"); }));
    for (auto bad : {L"NUL", L"nul.txt", L"cOn .txt", L"CONOUT$", L"CONIN$", L"prn", L"AUX.doc",
                     L"lPt9.txt", L"com1", L"COM¹.txt", L"LPT²", L"x.", L"x ", L"x:ads", L"x\t",
                     L"web\\..\\escape", L"web\\\\bad", L"web\\.\\bad"})
        CHECK(rejected([&] { cap::write_text(root / bad, "bad"); }));
    for (auto bad : {L"relative.txt", L"C:relative", LR"(\\.\NUL)", LR"(\\?\C:\file)", LR"(\\server\share\file)"})
        CHECK(rejected([&] { cap::read_text(bad); }));

    // Deny delete sharing so that the rename fails after writing the temp file.
    HANDLE held = CreateFileW(file.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
    CHECK(held != INVALID_HANDLE_VALUE);
    bool failed = rejected([&] { cap::write_text(file, "bad"); });
    CloseHandle(held);
    CHECK(failed && cap::read_text(file) == "🎨\r\n");
    for (auto& entry : fs::directory_iterator(root))
        CHECK(entry.path().filename().native().find(L".pending-") != 0);
}

void storage(const fs::path& root) {
    auto data = root / "org.example.App/Store";
    auto get = [&](std::string_view key) { return cap::store(data, "cap.store.get", key, ""); };
    auto set = [&](std::string_view key, std::string_view text) { return cap::store(data, "cap.store.set", key, text); };
    auto erase = [&](std::string_view key) { return cap::store(data, "cap.store.remove", key, ""); };
    CHECK(!get("x") && !erase("x"));
    CHECK(!set("x", "123") && !set("X", "456") && !set("x", "789"));
    CHECK(get("x") == "789" && get("X") == "456");
    CHECK(cap::read_text(data / "78.json") == "789");
    CHECK(!erase("X") && !get("X") && get("x") == "789");
    CHECK(rejected([&] { get(""); }));
    CHECK(rejected([&] { get("a\0b"sv); }));
    CHECK(rejected([&] { get(std::string(65, 'a')); }));
    CHECK(rejected([&] { cap::store(data, "other", "x", ""); }));
    const std::string key(64, 'a');
    CHECK(!set(key, "true") && get(key) == "true");
    const std::string limit = "\"" + std::string(CAP_STORE_LIMIT - 2, 'x') + "\"";
    CHECK(!set("x", limit) && get("x") == limit);
    CHECK(rejected([&] { set("x", limit + " "); }));
    CHECK(rejected([&] { set("x", "a\0b"sv); }));
    CHECK(rejected([&] { set("x", "\xff"); }));
    CHECK(get("x") == limit);
    auto value = data / "78.json";
    fs::resize_file(value, CAP_STORE_LIMIT + 1);
    CHECK(rejected([&] { get("x"); }));
    put(value, "\0"sv);
    CHECK(rejected([&] { get("x"); }));
    put(value, "\xff");
    CHECK(rejected([&] { get("x"); }));
    CHECK(!erase("x"));
    CHECK(fs::create_directory(value));
    CHECK(rejected([&] { get("x"); }));
    CHECK(rejected([&] { set("x", "1"); }));
    CHECK(rejected([&] { erase("x"); }));
    CHECK(fs::remove(value));
}

void links(const fs::path& root) {
    auto outside = root / "outside";
    CHECK(fs::create_directory(outside));
    put(outside / "secret", "secret");
    auto link = root / "web/link";
    junction(link, outside);
    CHECK(rejected([&] { cap::read_asset(root / "web", "link/secret"); }));
    CHECK(rejected([&] { cap::read_asset(link, "secret"); }));
    CHECK(rejected([&] { cap::read_text(link / "secret"); }));
    CHECK(rejected([&] { cap::write_text(link / "secret", "bad"); }));
    CHECK(rejected([&] { cap::store(link / "Store", "cap.store.set", "x", "123"); }));
    CHECK(!fs::exists(outside / "Store"));
    CHECK(RemoveDirectoryW(link.c_str()));

    auto redirected = root / "other.app/Store";
    CHECK(fs::create_directory(redirected.parent_path()));
    junction(redirected, outside);
    CHECK(rejected([&] { cap::store(redirected, "cap.store.set", "x", "123"); }));
    CHECK(!fs::exists(outside / "78.json"));
    CHECK(RemoveDirectoryW(redirected.c_str()));

    auto data = root / "org.example.App/Store";
    auto value = data / "78.json";
    std::error_code error;
    fs::create_symlink(outside / "secret", value, error);
    if (!error) {
        CHECK(rejected([&] { cap::read_asset(data, "78.json"); }));
        CHECK(rejected([&] { cap::read_text(value); }));
        CHECK(rejected([&] { cap::write_text(value, "bad"); }));
        for (auto method : {"cap.store.get", "cap.store.set", "cap.store.remove"})
            CHECK(rejected([&] { cap::store(data, method, "x", "123"); }));
        CHECK(fs::is_symlink(value));
    } else {
        CHECK(error.value() == ERROR_PRIVILEGE_NOT_HELD);
        std::puts("File symlink privilege unavailable. Directory junction checks passed.");
    }
    CHECK(cap::read_text(outside / "secret") == "secret");
}

int main() {
    try {
        Sandbox sandbox;
        conversions();
        assets(sandbox.root);
        documents(sandbox.root);
        storage(sandbox.root);
        links(sandbox.root);
        std::puts("Windows file and store isolation OK.");
        return 0;
    } catch (const std::exception& e) {
        std::fprintf(stderr, "%s\n", e.what());
        return 1;
    }
}
