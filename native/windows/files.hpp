#pragma once

#include <filesystem>
#include <optional>
#include <string>
#include <string_view>

namespace cap {
std::wstring wide(std::string_view utf8);
std::string utf8(std::wstring_view wide);

// Roots and picker paths are absolute local drive paths. Asset names use '/'.
std::string read_asset(const std::filesystem::path& root, std::string_view relative);
std::string read_text(const std::filesystem::path& path);
void write_text(const std::filesystem::path& path, std::string_view text);

// Creates the app-id and Store directories beneath the user's data directory.
// Only an absent key or a successful mutation returns nullopt.
std::optional<std::string> store(const std::filesystem::path& root, std::string_view method,
                                 std::string_view key, std::string_view text);
const char* mime(std::string_view path);
}
