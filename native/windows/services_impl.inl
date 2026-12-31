#include <wincred.h>
#include <winhttp.h>
#include <winsqlite/winsqlite3.h>
#include <json.hpp>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <map>
#include <thread>
#include <type_traits>
#include <vector>

#ifdef _MSC_VER
#pragma comment(lib, "winsqlite3.lib")
#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "advapi32.lib")
#endif

#include "services_sqlite.inl"

namespace cap::services {
using Path = std::filesystem::path;

static void require(bool allowed) {
    if (!allowed) throw std::domain_error("Service denied");
}

static bool allowed(const Json& list, const std::string& name) {
    if (!list.is_array() || name.empty()) return false;
    bool match = false;
    for (const auto& item : list) {
        if (!item.is_string() || item == "") return false;
        if (item == name) match = true;
    }
    return match;
}

static Json secure(const std::string& id, const std::string& method, const Json& args) {
    auto key = args.at("key").get<std::string>();
    bool get = method == "cap.secure.get", set = method == "cap.secure.set";
    if (key.empty() || wide(key).size() > 256) throw std::invalid_argument("Invalid credential key");
    // Credential Manager compares target names case-insensitively.
    std::wstring target = L"Capillary/";
    constexpr auto hex = L"0123456789abcdef";
    for (const auto& part : {id, key}) {
        for (unsigned char c : part) {
            if (c < 32 || c == 127) throw std::invalid_argument("Invalid credential key");
            target += hex[c >> 4];
            target += hex[c & 15];
        }
        target += L'/';
    }
    std::string value;
    if (set) {
        value = args.at("value").get<std::string>();
        if (value.size() > CRED_MAX_CREDENTIAL_BLOB_SIZE) throw std::invalid_argument("Credential too large");
    }
#if CAP_TEST
    static std::map<std::wstring, std::string> items;
    if (set) items[target] = value;
    else if (!get) items.erase(target);
    else if (items.count(target)) return items.at(target);
#else
    if (set) {
        CREDENTIALW entry{};
        entry.Type = CRED_TYPE_GENERIC;
        entry.TargetName = target.data();
        entry.Persist = CRED_PERSIST_LOCAL_MACHINE;
        entry.CredentialBlob = reinterpret_cast<BYTE*>(value.data());
        entry.CredentialBlobSize = static_cast<DWORD>(value.size());
        BOOL saved = CredWriteW(&entry, 0);
        SecureZeroMemory(value.data(), value.size());
        if (!saved) fail("Write credential");
    } else if (get) {
        PCREDENTIALW raw = nullptr;
        if (CredReadW(target.c_str(), CRED_TYPE_GENERIC, 0, &raw)) {
            std::unique_ptr<CREDENTIALW, decltype(&CredFree)> entry(raw, CredFree);
            if (raw->CredentialBlobSize) {
                value.assign(reinterpret_cast<char*>(raw->CredentialBlob), raw->CredentialBlobSize);
                SecureZeroMemory(raw->CredentialBlob, raw->CredentialBlobSize);
            }
            return value;
        }
        if (GetLastError() != ERROR_NOT_FOUND) fail("Read credential");
    } else if (!CredDeleteW(target.c_str(), CRED_TYPE_GENERIC, 0) && GetLastError() != ERROR_NOT_FOUND)
        fail("Delete credential");
#endif
    return nullptr;
}

static void single_link(HANDLE file) {
    BY_HANDLE_FILE_INFORMATION info{};
    if (!GetFileInformationByHandle(file, &info)) fail("Inspect file");
    require(info.nNumberOfLinks == 1);
}

static Json list_files(HANDLE dir) {
    Json names = Json::array();
    alignas(FILE_ID_BOTH_DIR_INFO) BYTE buffer[16384];
    while (GetFileInformationByHandleEx(dir, FileIdBothDirectoryInfo, buffer, sizeof buffer)) {
        auto info = reinterpret_cast<FILE_ID_BOTH_DIR_INFO*>(buffer);
        for (;;) {
            std::wstring_view name(info->FileName, info->FileNameLength / sizeof(wchar_t));
            if (name != L"." && name != L".." &&
                !(info->FileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DEVICE))) {
                if (!(info->FileAttributes & FILE_ATTRIBUTE_DIRECTORY)) {
                    auto file = child(dir, name, 0, FILE_OPEN);
                    single_link(file.get());
                }
                names.push_back(utf8(name));
                if (names.size() > 4096) throw std::length_error("Directory too large");
            }
            if (!info->NextEntryOffset) break;
            info = reinterpret_cast<FILE_ID_BOTH_DIR_INFO*>(reinterpret_cast<BYTE*>(info) + info->NextEntryOffset);
        }
    }
    if (GetLastError() != ERROR_NO_MORE_FILES) fail("List files");
    std::sort(names.begin(), names.end());
    return names;
}

static Json files(HANDLE root, const std::string& method, const Json& args) {
    bool write = method == "cap.fs.write", list = method == "cap.fs.list";
    auto path = wide(args.at("path").get<std::string>());
    require(path.size() <= 1024);
    std::vector<std::wstring_view> parts;
    if (!list || (!path.empty() && path != L".")) {
        std::wstring_view rest(path);
        for (;;) {
            auto slash = rest.find(L'/');
            auto name = rest.substr(0, slash);
            try { check_name(name); }
            catch (const std::invalid_argument&) { require(false); }
            parts.push_back(name);
            if (slash == rest.npos) break;
            rest.remove_prefix(slash + 1);
        }
    }
    std::string text;
    if (write) {
        text = args.at("text").get<std::string>();
        check_text(text, CAP_TEXT_LIMIT);
    }
    DWORD access = FILE_TRAVERSE | (list ? FILE_LIST_DIRECTORY : 0);
    auto dir = child(root, L"Files", access, FILE_OPEN_IF, true);
    for (size_t i = 0; i < parts.size() - (list ? 0 : 1); ++i) {
        dir = child(dir.get(), parts[i], access, write ? FILE_OPEN_IF : FILE_OPEN, true, !list && !write);
        if (!dir) return nullptr;
    }
    if (list) return list_files(dir.get());
    bool stat = method == "cap.fs.stat", remove = method == "cap.fs.remove";
    auto name = parts.back();
    Handle file;
    try {
        file = child(dir.get(), name, remove ? DELETE : (write || stat ? 0 : GENERIC_READ), FILE_OPEN, false, true);
        if (file) single_link(file.get());
    } catch (const std::system_error&) {
        if (!stat) throw;
        file = child(dir.get(), name, 0, FILE_OPEN, true);
    }
    if (write) {
        file.reset(); // Do not keep the destination open during replacement.
        replace(dir.get(), name, text);
    } else if (file) {
        if (stat) {
            FILE_BASIC_INFO info{};
            if (!GetFileInformationByHandleEx(file.get(), FileBasicInfo, &info, sizeof info)) fail("Stat file");
            return info.LastWriteTime.QuadPart / 10000 - 11644473600000LL;
        }
        if (!remove) return read(file.get(), CAP_TEXT_LIMIT, true);
        if (!remove_file(file.get())) fail("Delete file");
    }
    return nullptr;
}

#include "services_http.inl"
#include "services_process.inl"

Json invoke(const Json& metadata, const Path& storage, const std::string& method, const Json& args) {
    require(metadata.contains("services") && metadata.at("services").is_object());
    const auto& config = metadata.at("services");
    auto enabled = [&](const char* key) {
        return config.contains(key) && config.at(key).is_boolean() && config.at(key).get<bool>();
    };
    auto id = metadata.at("id").get<std::string>();
    check_name(wide(id));
    if (method == "cap.http.request") {
        require(config.contains("http"));
        return request(config.at("http"), args);
    }
    if (method == "cap.process.run") {
        require(config.contains("process"));
        return run_helper(config.at("process"), args);
    }
    if (method == "cap.secure.get" || method == "cap.secure.set" || method == "cap.secure.remove") {
        require(enabled("secure"));
        return secure(id, method, args);
    }

    bool sqlite = method == "cap.sqlite.query";
    require(sqlite || method == "cap.fs.list" || method == "cap.fs.read" || method == "cap.fs.stat" ||
            method == "cap.fs.write" || method == "cap.fs.remove");
    require(enabled(sqlite ? "sqlite" : "fs"));
    auto root = storage.parent_path();
#if CAP_TEST
    root /= wide(id);
#endif
    auto dir = open_directory(root.native(), true);
    if (!sqlite) return files(dir.get(), method, args);
    // SQLite opens filenames itself. Check its database and sidecars in the
    // private app directory, outside the tree exposed to cap.fs.
    for (auto name : {L"Data.sqlite", L"Data.sqlite-journal", L"Data.sqlite-wal", L"Data.sqlite-shm"}) {
        auto file = child(dir.get(), name, 0, FILE_OPEN, false, true);
        if (file) single_link(file.get());
    }
    return query((root / L"Data.sqlite").u8string(), args);
}
}
