#include "files.hpp"
#include "../files.h"
#include <windows.h>
#include <winternl.h>
#include <sddl.h>
#include <bcrypt.h>
#include <climits>
#include <cstddef>
#include <cstring>
#include <memory>
#include <stdexcept>
#include <system_error>

#ifdef _MSC_VER
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "ntdll.lib")
#endif

// The desktop SDK exposes NtCreateFile but omits the matching handle-relative
// rename declaration and the FileRenameInformation (10) information class.
#ifndef __MINGW32__
extern "C" NTSTATUS NTAPI NtSetInformationFile(HANDLE, PIO_STATUS_BLOCK, PVOID, ULONG, ULONG);
constexpr ULONG FileRenameInformation = 10;
#endif

namespace cap {
namespace {
[[noreturn]] void fail(const char* operation, DWORD error = GetLastError()) {
    throw std::system_error(static_cast<int>(error), std::system_category(), operation);
}

int length(size_t n) {
    if (n > INT_MAX) throw std::length_error("String too long");
    return static_cast<int>(n);
}

int wide_length(std::string_view input) {
    if (input.empty()) return 0;
    int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, input.data(), length(input.size()), nullptr, 0);
    if (!n) fail("Invalid UTF-8");
    return n;
}
}

std::wstring wide(std::string_view input) {
    int n = wide_length(input);
    std::wstring result(n, L'\0');
    if (n && !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, input.data(), length(input.size()), result.data(), n))
        fail("Invalid UTF-8");
    return result;
}

std::string utf8(std::wstring_view input) {
    if (input.empty()) return {};
    int count = length(input.size());
    int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, input.data(), count, nullptr, 0, nullptr, nullptr);
    if (!n) fail("Invalid UTF-16");
    std::string result(n, '\0');
    if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, input.data(), count, result.data(), n, nullptr, nullptr))
        fail("Invalid UTF-16");
    return result;
}

namespace {
struct Close {
    void operator()(HANDLE h) const { CloseHandle(h); }
};
using Handle = std::unique_ptr<void, Close>;

struct PrivateAccess {
    PSECURITY_DESCRIPTOR descriptor = nullptr;
    PrivateAccess() {
        // Protected DACL, full access for the owner only, even in a shared folder.
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
                L"D:P(A;;FA;;;OW)", SDDL_REVISION_1, &descriptor, nullptr))
            fail("Create private permissions");
    }
    ~PrivateAccess() { LocalFree(descriptor); }
    PrivateAccess(const PrivateAccess&) = delete;
    PrivateAccess& operator=(const PrivateAccess&) = delete;
};

void check_text(std::string_view text, size_t limit) {
    if (text.size() > limit) throw std::length_error("Text too large");
    if (text.find('\0') != text.npos) throw std::invalid_argument("NUL in text");
    wide_length(text);
}

void check_name(std::wstring_view name) {
    if (name.empty() || name.size() > 255 || name.back() == L'.' || name.back() == L' ' ||
        name.find_first_of(L"\\/:*?\"<>|") != name.npos)
        throw std::invalid_argument("Invalid path component");
    for (wchar_t c : name)
        if (c < 32 || c == 127) throw std::invalid_argument("Control character in path");

    // Device names remain reserved before an extension, even with spaces.
    std::wstring base(name.substr(0, name.find(L'.')));
    while (!base.empty() && base.back() == L' ') base.pop_back();
    for (auto& c : base)
        if (c >= L'a' && c <= L'z') c -= L'a' - L'A';
    if (base == L"CON" || base == L"PRN" || base == L"AUX" || base == L"NUL" ||
        base == L"CONIN$" || base == L"CONOUT$" || base == L"CLOCK$" ||
        (base.size() == 4 && (base.compare(0, 3, L"COM") == 0 || base.compare(0, 3, L"LPT") == 0) &&
         std::wstring_view(L"0123456789¹²³").find(base[3]) != name.npos))
        throw std::invalid_argument("Reserved device name");
}

void check_type(HANDLE h, bool directory) {
    BY_HANDLE_FILE_INFORMATION info{};
    if (GetFileType(h) != FILE_TYPE_DISK || !GetFileInformationByHandle(h, &info) ||
        (info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DEVICE)) ||
        ((info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) != directory)
        throw std::runtime_error("Expected a regular file or directory without reparse points");
}

// Like openat, resolve exactly one name against an already checked directory.
// No subsequent operation reopens a validated path by its absolute name.
Handle child(HANDLE parent, std::wstring_view name, DWORD access, DWORD disposition,
             bool directory = false, bool missing_ok = false) {
    check_name(name);
    UNICODE_STRING component{};
    component.Buffer = const_cast<wchar_t*>(name.data());
    component.Length = component.MaximumLength = static_cast<USHORT>(name.size() * sizeof(wchar_t));
    std::optional<PrivateAccess> privacy;
    if (disposition != FILE_OPEN) privacy.emplace();
    OBJECT_ATTRIBUTES attributes{};
    InitializeObjectAttributes(&attributes, &component, OBJ_CASE_INSENSITIVE, parent,
                               privacy ? privacy->descriptor : nullptr);
    IO_STATUS_BLOCK io{};
    HANDLE raw = nullptr;
    DWORD sharing = disposition == FILE_CREATE ? 0 : FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
    DWORD options = FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT |
                    (directory ? FILE_DIRECTORY_FILE : FILE_NON_DIRECTORY_FILE);
    NTSTATUS status = NtCreateFile(&raw, access | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        &attributes, &io, nullptr, FILE_ATTRIBUTE_NORMAL, sharing, disposition, options, nullptr, 0);
    if (status < 0) {
        DWORD error = RtlNtStatusToDosError(status);
        if (missing_ok && error == ERROR_FILE_NOT_FOUND) return {};
        fail("Open file or directory", error);
    }
    Handle h(raw);
    check_type(h.get(), directory);
    return h;
}

Handle open_directory(std::wstring_view path, bool create_store = false) {
    utf8(path); // Reject unpaired UTF-16 surrogates from native paths.
    if (path.size() < 3 || !((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z')) ||
        path[1] != L':' || (path[2] != L'\\' && path[2] != L'/'))
        throw std::invalid_argument("Expected an absolute local drive path");
    wchar_t drive[] = {path[0], L':', L'\\', 0};
    UINT type = GetDriveTypeW(drive);
    if (type == DRIVE_REMOTE || type == DRIVE_UNKNOWN || type == DRIVE_NO_ROOT_DIR)
        throw std::invalid_argument("Expected a local drive");
    HANDLE raw = CreateFileW(drive, FILE_TRAVERSE | FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (raw == INVALID_HANDLE_VALUE) fail("Open drive");
    Handle dir(raw);
    check_type(dir.get(), true);
    path.remove_prefix(3);
    if (!path.empty() && (path.back() == L'\\' || path.back() == L'/')) {
        path.remove_suffix(1);
        if (path.empty() || path.back() == L'\\' || path.back() == L'/')
            throw std::invalid_argument("Empty directory name");
    }
    while (!path.empty()) {
        auto end = path.find_first_of(L"\\/");
        // Only the final <app-id>/Store pair may need to be created.
        bool create = create_store && (end == path.npos || path.find_first_of(L"\\/", end + 1) == path.npos);
        dir = child(dir.get(), path.substr(0, end), FILE_TRAVERSE, create ? FILE_OPEN_IF : FILE_OPEN, true);
        if (end == path.npos) break;
        path.remove_prefix(end + 1);
    }
    return dir;
}

struct SelectedFile {
    Handle parent;
    std::wstring_view name;
    explicit SelectedFile(std::wstring_view path) {
        auto slash = path.find_last_of(L"\\/");
        if (slash == path.npos) throw std::invalid_argument("Expected an absolute file path");
        parent = open_directory(path.substr(0, slash + 1));
        name = path.substr(slash + 1);
        utf8(name);
        check_name(name);
    }
};

std::string read(HANDLE file, size_t limit, bool text) {
    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file, &size)) fail("Read file size");
    if (size.QuadPart < 0 || static_cast<ULONGLONG>(size.QuadPart) > limit)
        throw std::length_error("File too large");
    std::string bytes(static_cast<size_t>(size.QuadPart), '\0');
    for (size_t offset = 0; offset < bytes.size();) {
        DWORD count = 0;
        if (!ReadFile(file, bytes.data() + offset, static_cast<DWORD>(bytes.size() - offset), &count, nullptr))
            fail("Read file");
        if (!count) throw std::runtime_error("Unexpected end of file");
        offset += count;
    }
    if (text) check_text(bytes, limit);
    return bytes;
}

bool remove_file(HANDLE file) {
    FILE_DISPOSITION_INFO info{TRUE};
    return SetFileInformationByHandle(file, FileDispositionInfo, &info, sizeof(info)) != FALSE;
}

void replace(HANDLE dir, std::wstring_view name, std::string_view text) {
    // Reject existing non-files and links. A rename replaces the directory
    // entry itself and never follows a link substituted after this check.
    child(dir, name, 0, FILE_OPEN, false, true);
    ULONGLONG nonce;
    if (BCryptGenRandom(nullptr, reinterpret_cast<PUCHAR>(&nonce), sizeof(nonce), BCRYPT_USE_SYSTEM_PREFERRED_RNG) < 0)
        throw std::runtime_error("Could not generate temporary filename");
    auto temp = child(dir, L".pending-" + std::to_wstring(nonce), GENERIC_WRITE | DELETE, FILE_CREATE);
    try {
        for (size_t offset = 0; offset < text.size();) {
            DWORD count = 0;
            if (!WriteFile(temp.get(), text.data() + offset, static_cast<DWORD>(text.size() - offset), &count, nullptr))
                fail("Write file");
            if (!count) throw std::runtime_error("Short write");
            offset += count;
        }
        if (!FlushFileBuffers(temp.get())) fail("Flush file");
        // FILE_RENAME_INFO ends with a variable-length UTF-16 name.
        struct Rename {
            DWORD replace;
            HANDLE directory;
            DWORD bytes;
            wchar_t filename[255];
        } rename{};
        static_assert(offsetof(Rename, filename) == offsetof(FILE_RENAME_INFO, FileName));
        rename.replace = TRUE;
        rename.directory = dir;
        rename.bytes = static_cast<DWORD>(name.size() * sizeof(wchar_t));
        std::memcpy(rename.filename, name.data(), rename.bytes);
        IO_STATUS_BLOCK io{};
        NTSTATUS status = NtSetInformationFile(temp.get(), &io, &rename, sizeof(rename), FileRenameInformation);
        if (status < 0) fail("Replace file", RtlNtStatusToDosError(status));
    } catch (...) {
        remove_file(temp.get());
        throw;
    }
}
}

#if CAP_BUFFERS
// Buffer names come only from the compiled manifest. Resolve each component
// through the same handle-relative, reparse-point-safe path as packaged assets.
extern "C" HANDLE cap_open_buffer_file(const char *filename) {
    try {
        std::wstring exe(32768, 0);
        DWORD length = GetModuleFileNameW(nullptr, exe.data(), static_cast<DWORD>(exe.size()));
        if (!length || length >= exe.size()) return nullptr;
        exe.resize(length);
        auto resources = std::filesystem::path(exe).parent_path() / L"resources";
        auto dir = open_directory(resources.native());
        return child(dir.get(), wide(filename), GENERIC_READ, FILE_OPEN).release();
    } catch (const std::exception&) { return nullptr; }
}
#endif

std::string read_asset(const std::filesystem::path& root, std::string_view relative) {
    if (relative.size() > 1024 || relative.find_first_of("\\:%?#") != relative.npos)
        throw std::invalid_argument("Invalid asset path");
    auto dir = open_directory(root.native());
    for (;;) {
        auto slash = relative.find('/');
        auto part = relative.substr(0, slash);
        if (part.empty() || part.size() > 255 || part.front() == '.')
            throw std::invalid_argument("Invalid asset component");
        auto name = wide(part);
        if (slash == relative.npos) {
            auto file = child(dir.get(), name, GENERIC_READ, FILE_OPEN);
            return read(file.get(), CAP_ASSET_LIMIT, false);
        }
        dir = child(dir.get(), name, FILE_TRAVERSE, FILE_OPEN, true);
        relative.remove_prefix(slash + 1);
    }
}

std::string read_text(const std::filesystem::path& path) {
    SelectedFile selected(path.native());
    auto file = child(selected.parent.get(), selected.name, GENERIC_READ, FILE_OPEN);
    return read(file.get(), CAP_TEXT_LIMIT, true);
}

void write_text(const std::filesystem::path& path, std::string_view text) {
    check_text(text, CAP_TEXT_LIMIT);
    SelectedFile selected(path.native());
    replace(selected.parent.get(), selected.name, text);
}

std::optional<std::string> store(const std::filesystem::path& root, std::string_view method,
                                 std::string_view key, std::string_view text) {
    if (key.empty()) throw std::invalid_argument("Empty storage key");
    check_text(key, 64);
    if (method == "cap.store.set") check_text(text, CAP_STORE_LIMIT);
    else if (method != "cap.store.get" && method != "cap.store.remove")
        throw std::invalid_argument("Unknown storage method");
    std::wstring name;
    constexpr auto hex = L"0123456789abcdef";
    for (unsigned char c : key) {
        name += hex[c >> 4];
        name += hex[c & 15];
    }
    name += L".json";
    auto dir = open_directory(root.native(), true);
    if (method == "cap.store.set") {
        replace(dir.get(), name, text);
    } else {
        bool get = method == "cap.store.get";
        auto file = child(dir.get(), name, get ? GENERIC_READ : DELETE, FILE_OPEN, false, true);
        if (file && get) return read(file.get(), CAP_STORE_LIMIT, true);
        if (file && !remove_file(file.get())) fail("Delete stored value");
    }
    return std::nullopt;
}

const char* mime(std::string_view path) {
    static const struct { std::string_view ext; const char* type; } types[] = {
        {"html", "text/html"}, {"css", "text/css"}, {"js", "text/javascript"},
        {"mjs", "text/javascript"}, {"json", "application/json"}, {"svg", "image/svg+xml"},
        {"png", "image/png"}, {"jpg", "image/jpeg"}, {"jpeg", "image/jpeg"},
        {"webp", "image/webp"}, {"avif", "image/avif"}, {"gif", "image/gif"},
        {"ico", "image/x-icon"}, {"woff2", "font/woff2"}, {"woff", "font/woff"},
        {"ttf", "font/ttf"}, {"otf", "font/otf"}, {"txt", "text/plain"},
        {"mp4", "video/mp4"}, {"webm", "video/webm"}, {"mp3", "audio/mpeg"},
        {"wav", "audio/wav"}, {"wasm", "application/wasm"}
    };
    auto dot = path.rfind('.');
    if (dot != path.npos) {
        std::string ext(path.substr(dot + 1));
        for (auto& c : ext)
            if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
        for (auto& type : types)
            if (ext == type.ext) return type.type;
    }
    return "application/octet-stream";
}
}

#if CAP_SERVICES
#include "services_impl.inl"
#endif
