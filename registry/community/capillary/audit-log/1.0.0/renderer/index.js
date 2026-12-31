const outcomes = new Set(["success", "failure", "denied"]);
const maxEntries = 1000;
const day = 86400000;

function vocabulary(input, minimum) {
    if (!Array.isArray(input) || input.length < minimum || input.length > 128) {
        throw new RangeError("Invalid audit vocabulary size");
    }
    const names = new Set();
    for (const name of input) {
        if (typeof name !== "string" || name.length > 64 || !/^[a-z][a-z0-9_.-]*$/.test(name) ||
            names.has(name)) throw new TypeError("Expected unique lowercase audit labels");
        names.add(name);
    }
    return names;
}

function allowed(names, value) {
    return typeof value === "string" && value.length <= 64 && names.has(value);
}

function own(record, key) {
    const field = Object.getOwnPropertyDescriptor(record, key);
    if (!field || !Object.hasOwn(field, "value")) throw new TypeError("Invalid audit entry");
    return field.value;
}

export function createAuditLog(events, { reasons = [], capacity = 100, maxAgeMs = 7 * day } = {}) {
    const actions = vocabulary(events, 1);
    const codes = vocabulary(reasons, 0);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > maxEntries) {
        throw new RangeError("Expected a capacity from 1 to 1000");
    }
    if (!Number.isInteger(maxAgeMs) || maxAgeMs < 1 || maxAgeMs > 365 * day) {
        throw new RangeError("Expected a retention period from 1 ms to 365 days");
    }
    let records = [];

    function entry(time, event, outcome, reason) {
        if (!allowed(actions, event) || !allowed(outcomes, outcome) || (reason !== null && !allowed(codes, reason))) {
            throw new TypeError("Unknown audit event, outcome or reason");
        }
        return { time, event, outcome, reason };
    }

    function retain(rows, now) {
        const cutoff = new Date(now - maxAgeMs).toISOString();
        // Filter all entries because the system clock can move backwards.
        return rows.filter(row => row.time > cutoff).slice(-capacity);
    }

    function prune() {
        const size = records.length;
        records = retain(records, Date.now());
        return size - records.length;
    }

    function record(event, outcome, reason = null) {
        const now = Date.now();
        const row = entry(new Date(now).toISOString(), event, outcome, reason);
        records.push(row);
        records = retain(records, now);
        return { ...row };
    }

    function restore(snapshot) {
        const size = Array.isArray(snapshot) ? own(snapshot, "length") : null;
        if (!Number.isInteger(size) || size < 0 || size > maxEntries) {
            throw new TypeError("Expected up to 1000 audit entries");
        }
        const now = Date.now();
        const rows = [];
        // Validate and rebuild the entire snapshot before replacing live history.
        for (let i = 0; i < size; i++) {
            const row = own(snapshot, i);
            if (!row || typeof row !== "object" || Array.isArray(row)) {
                throw new TypeError("Invalid audit entry");
            }
            const time = own(row, "time");
            const stamp = typeof time === "string" && time.length === 24 ? Date.parse(time) : NaN;
            if (!Number.isFinite(stamp) || stamp > now || new Date(stamp).toISOString() !== time) {
                throw new TypeError("Invalid audit timestamp");
            }
            rows.push(entry(time, own(row, "event"), own(row, "outcome"), own(row, "reason")));
        }
        records = retain(rows, now);
    }

    return {
        record, restore, prune,
        entries() {
            prune();
            return records.map(row => ({ ...row }));
        },
        toJSONLines() {
            prune();
            return records.map(row => JSON.stringify(row) + "\n").join("");
        },
        clear() { records = []; }
    };
}
