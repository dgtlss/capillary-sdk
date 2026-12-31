// Called on the single app worker. The implementations share the checked
// handle-relative filesystem primitives in files.cpp.
namespace services {
Json invoke(const Json& metadata, const Path& storage, const std::string& method, const Json& args);
}

Json cap_service(Desktop& app, const Json& op) {
    try {
        const auto& method = op.at("method").get_ref<const std::string&>();
        const auto& text = op.at("text").get_ref<const std::string&>();
        if (text.size() > CAP_MAX_REQUEST || text.find('\0') != text.npos)
            throw std::invalid_argument("Invalid payload");
        auto args = Json::parse(text);
        if (!args.is_object()) throw std::invalid_argument("Invalid arguments");
        auto result = services::invoke(app.metadata, app.storage, method, args);
        if (result.dump().size() > CAP_MAX_REPLY - 64)
            return error("too_large", "Service result exceeded the reply limit.");
        return ok(std::move(result));
    } catch (const std::domain_error&) {
        return error("forbidden", "Service or resource is not allowed.");
    } catch (const Json::exception&) {
        return error("invalid_argument", "Invalid service arguments.");
    } catch (const std::invalid_argument&) {
        return error("invalid_argument", "Invalid service arguments.");
    } catch (...) {
        return error("service", "The service could not complete the request.");
    }
}
