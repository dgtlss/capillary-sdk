// Included by services_impl.inl and by the portable SQLite service test.
namespace cap::services {
using Json = nlohmann::json;

static int SQLITE_CALLBACK authorize(void*, int action, const char*, const char* function,
                                     const char*, const char*) {
    switch (action) {
        case SQLITE_ATTACH: // Also covers VACUUM INTO.
        case SQLITE_DETACH:
        case SQLITE_PRAGMA:
        case SQLITE_CREATE_VTABLE:
        case SQLITE_DROP_VTABLE:
        case SQLITE_TRANSACTION:
        case SQLITE_SAVEPOINT:
            return SQLITE_DENY;
        case SQLITE_FUNCTION:
            if (function && (!sqlite3_stricmp(function, "load_extension") ||
                             !sqlite3_stricmp(function, "readfile") || !sqlite3_stricmp(function, "writefile"))) return SQLITE_DENY;
    }
    return SQLITE_OK;
}

static void sql_check(int result) {
    if (result != SQLITE_OK) throw std::runtime_error("SQLite operation failed");
}

static void bind_value(sqlite3_stmt* stmt, int index, const Json& value) {
    if (value.is_null()) sql_check(sqlite3_bind_null(stmt, index));
    else if (value.is_boolean()) sql_check(sqlite3_bind_int(stmt, index, value.get<bool>()));
    else if (value.is_number_integer()) {
        if (value.is_number_unsigned() && value.get<uint64_t>() > INT64_MAX)
            throw std::invalid_argument("Integer out of range");
        sql_check(sqlite3_bind_int64(stmt, index, value.get<int64_t>()));
    } else if (value.is_number_float()) sql_check(sqlite3_bind_double(stmt, index, value.get<double>()));
    else if (value.is_string()) {
        const auto& text = value.get_ref<const std::string&>();
        sql_check(sqlite3_bind_text(stmt, index, text.data(), static_cast<int>(text.size()), SQLITE_TRANSIENT));
    } else throw std::invalid_argument("Invalid SQL parameter");
}

static Json column(sqlite3_stmt* stmt, int i) {
    switch (sqlite3_column_type(stmt, i)) {
        case SQLITE_NULL: return nullptr;
        case SQLITE_INTEGER: return sqlite3_column_int64(stmt, i);
        case SQLITE_FLOAT: {
            double n = sqlite3_column_double(stmt, i);
            if (std::isfinite(n)) return n;
            break;
        }
        case SQLITE_TEXT: {
            auto text = reinterpret_cast<const char*>(sqlite3_column_text(stmt, i));
            if (text) return std::string(text, sqlite3_column_bytes(stmt, i));
        }
    }
    throw std::runtime_error("Unsupported SQLite result");
}

static int SQLITE_CALLBACK expired(void* context) {
    using Clock = std::chrono::steady_clock;
    return Clock::now() >= *static_cast<Clock::time_point*>(context);
}

static Json query(const std::string& filename, const Json& args) {
    const auto& sql = args.at("sql").get_ref<const std::string&>();
    const Json empty = Json::array();
    const auto& params = args.contains("params") ? args.at("params") : empty;
    if (sql.empty() || sql.size() > CAP_TEXT_LIMIT || sql.find('\0') != sql.npos || !params.is_array())
        throw std::invalid_argument("Invalid SQL");

    auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    sqlite3* raw = nullptr;
    int rc = sqlite3_open_v2(filename.c_str(), &raw, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nullptr);
    std::unique_ptr<sqlite3, decltype(&sqlite3_close)> db(raw, sqlite3_close);
    sql_check(rc);
    sql_check(sqlite3_busy_timeout(raw, 1000));
#ifdef SQLITE_DBCONFIG_DEFENSIVE
    sql_check(sqlite3_db_config(raw, SQLITE_DBCONFIG_DEFENSIVE, 1, nullptr));
#endif
#ifdef SQLITE_DBCONFIG_TRUSTED_SCHEMA
    sql_check(sqlite3_db_config(raw, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, nullptr));
#endif
    sqlite3_limit(raw, SQLITE_LIMIT_LENGTH, CAP_TEXT_LIMIT);
    sqlite3_limit(raw, SQLITE_LIMIT_ATTACHED, 0);
    sqlite3_limit(raw, SQLITE_LIMIT_COLUMN, 256);
    sqlite3_progress_handler(raw, 1000, expired, &deadline);
    sql_check(sqlite3_set_authorizer(raw, authorize, nullptr));

    sqlite3_stmt* statement = nullptr;
    const char* tail = nullptr;
    rc = sqlite3_prepare_v2(raw, sql.c_str(), -1, &statement, &tail);
    std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> stmt(statement, sqlite3_finalize);
    sql_check(rc);
    if (!statement || tail[std::strspn(tail, " \t\r\n")] ||
        static_cast<size_t>(sqlite3_bind_parameter_count(statement)) != params.size())
        throw std::invalid_argument("Expected one statement and matching parameters");
    int index = 1;
    for (const auto& value : params) bind_value(statement, index++, value);

    Json rows = Json::array();
    size_t bytes = 0;
    while ((rc = sqlite3_step(statement)) == SQLITE_ROW) {
        Json row = Json::object();
        for (int i = 0; i < sqlite3_column_count(statement); ++i) {
            const char* name = sqlite3_column_name(statement, i);
            if (!name || row.contains(name)) throw std::runtime_error("Missing or duplicate SQLite column name");
            auto value = column(statement, i);
            bytes += std::strlen(name) + value.dump().size() + 4;
            if (bytes > CAP_TEXT_LIMIT || rows.size() >= 10000)
                throw std::length_error("SQLite result too large");
            row[name] = std::move(value);
        }
        rows.push_back(std::move(row));
    }
    if (rc != SQLITE_DONE) throw std::runtime_error("SQLite query failed");
    return rows;
}
}
