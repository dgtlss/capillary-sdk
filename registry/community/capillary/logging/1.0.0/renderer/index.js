const levels = ["debug", "info", "warn", "error"];
const sensitive = /password|passwd|secret|token|authorization|cookie|api[-_]?key/i;

function copyFields(fields, redact) {
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
        throw new TypeError("Expected a flat object of log fields");
    }
    const keys = Object.keys(fields);
    if (keys.length > 16) throw new RangeError("Too many log fields");
    return Object.fromEntries(keys.map(key => {
        if (!key.length || key.length > 64) throw new RangeError("Invalid log field name");
        if (sensitive.test(key) || redact.has(key.toLowerCase())) return [key, "[redacted]"];
        const value = fields[key];
        if (typeof value === "string") return [key, value.slice(0, 512)];
        if (value === null || typeof value === "boolean" || Number.isFinite(value)) return [key, value];
        throw new TypeError("Expected string, finite number, boolean or null log fields");
    }));
}

export function createLogger({ level = "info", capacity = 100, redact = [] } = {}) {
    if (!levels.includes(level)) throw new TypeError("Unknown log level");
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 1000) {
        throw new RangeError("Expected a capacity from 1 to 1000");
    }
    if (!Array.isArray(redact) || redact.some(key => typeof key !== "string")) {
        throw new TypeError("Expected an array of field names to redact");
    }
    const hidden = new Set(redact.map(key => key.toLowerCase()));
    const records = [];
    function write(severity, message, fields = {}) {
        if (levels.indexOf(severity) < levels.indexOf(level)) return false;
        if (typeof message !== "string") throw new TypeError("Expected a string message");
        const record = { time: new Date().toISOString(), level: severity,
            message: message.slice(0, 2048), fields: copyFields(fields, hidden) };
        if (records.length === capacity) records.shift();
        records.push(record);
        return true;
    }
    return {
        debug: (message, fields) => write("debug", message, fields),
        info: (message, fields) => write("info", message, fields),
        warn: (message, fields) => write("warn", message, fields),
        error: (message, fields) => write("error", message, fields),
        entries: () => records.map(record => ({ ...record, fields: { ...record.fields } })),
        toJSONLines: () => records.map(record => JSON.stringify(record) + "\n").join(""),
        clear() { records.length = 0; }
    };
}
