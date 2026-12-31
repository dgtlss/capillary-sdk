#pragma once

#include <json.hpp>
#include <string>
#include <vector>

namespace cap {
inline std::string ascii_lower(std::string value) {
    for (char& c : value) if ('A' <= c && c <= 'Z') c += 'a' - 'A';
    return value;
}

// The shell and secondary processes supply untrusted arguments. Match only
// declared protocols and document types. Never resolve paths or open files.
template<class Send>
void shell_arguments(const nlohmann::json& options, const std::vector<std::string>& arguments, Send send) {
    nlohmann::json files = nlohmann::json::array();
    for (const auto& arg : arguments) {
        if (arg.empty() || arg.find_first_of("\r\n\t\"") != std::string::npos) continue;
        auto colon = arg.find(':');
        bool drive = colon == 1 && arg.size() >= 3 && (arg[2] == '\\' || arg[2] == '/') &&
                     (('A' <= arg[0] && arg[0] <= 'Z') || ('a' <= arg[0] && arg[0] <= 'z'));
        if (!drive && colon != std::string::npos) {
            if (!options.contains("schemes")) continue;
            auto scheme = ascii_lower(arg.substr(0, colon));
            for (const auto& allowed : options.at("schemes")) {
                if (scheme == allowed) {
                    send("url", nlohmann::json(arg).dump());
                    break;
                }
            }
            continue;
        }
        if (!options.contains("documents") || (!drive && arg.rfind("\\\\", 0) != 0) ||
            arg.find(':', 2) != std::string::npos) continue;
        auto dot = arg.rfind('.');
        if (dot == std::string::npos) continue;
        auto suffix = ascii_lower(arg.substr(dot + 1));
        for (const auto& document : options.at("documents")) {
            const auto& ext = document.at("extension");
            if (ext == suffix || ext == "." + suffix) {
                files.push_back(arg);
                break;
            }
        }
    }
    if (!files.empty()) send("files", files.dump());
}
}
