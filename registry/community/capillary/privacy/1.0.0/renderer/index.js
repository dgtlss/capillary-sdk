const decisions = new Set(["granted", "denied", "withdrawn"]);
const day = 86_400_000;

function owns(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
}

function identifier(value) {
    return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(value);
}

function register(items, validate) {
    if (!Array.isArray(items)) throw new TypeError("Expected an array of definitions");
    const definitions = new Map();
    for (const item of items) {
        const definition = { ...item };
        if (!identifier(definition.id) || definitions.has(definition.id)) {
            throw new TypeError("Expected unique IDs");
        }
        validate(definition);
        definitions.set(definition.id, definition);
    }
    return id => {
        if (!definitions.has(id)) throw new RangeError("Unknown privacy ID");
        return definitions.get(id);
    };
}

// Copy plain JSON values without invoking toJSON or silently dropping unsupported values.
function copyData(value, ancestors = new Set()) {
    if (value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) {
        return value;
    }
    if (typeof value !== "object" || ancestors.has(value)) throw new TypeError("Expected JSON data");
    ancestors.add(value);
    let copy;
    if (Array.isArray(value)) {
        copy = Array.from(value, item => copyData(item, ancestors));
    } else {
        const prototype = Object.getPrototypeOf(value);
        if (prototype !== Object.prototype && prototype !== null) throw new TypeError("Expected plain JSON objects");
        copy = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyData(item, ancestors)]));
    }
    ancestors.delete(value);
    return copy;
}

export function createPrivacy({ purposes = [], collections = [] }) {
    const purpose = register(purposes, ({ version, read, write }) => {
        if (!identifier(version) || typeof read !== "function" || typeof write !== "function") {
            throw new TypeError("Consent requires a version, read hook and write hook");
        }
    });
    const collection = register(collections, ({ exportData, deleteData, retentionDays, deleteBefore }) => {
        if (typeof exportData !== "function" || typeof deleteData !== "function") {
            throw new TypeError("Collections require exportData and deleteData hooks");
        }
        if (retentionDays !== undefined || deleteBefore !== undefined) {
            if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 36500 ||
                typeof deleteBefore !== "function") {
                throw new TypeError("Retention requires 1–36500 whole days and a deleteBefore hook");
            }
        }
    });
    if (!purposes.length && !collections.length) throw new TypeError("Configure a purpose or collection");

    // Reject overlap instead of queuing destructive work behind a stale confirmation.
    const busy = new Set();
    async function run(definition, operation) {
        if (busy.has(definition)) throw new Error("Privacy operation already in progress");
        busy.add(definition);
        try {
            return await operation();
        } finally {
            busy.delete(definition);
        }
    }

    async function consent(id) {
        const definition = purpose(id);
        const { version, read } = definition;
        return run(definition, async () => {
            const saved = await read();
            if (saved === null) return { id, version, status: "missing", record: null };
            if (typeof saved !== "object" || Array.isArray(saved) ||
                !["id", "version", "decision", "decidedAt"].every(key => owns(saved, key))) {
                throw new TypeError("Invalid consent record");
            }
            const { id: savedId, version: savedVersion, decision, decidedAt } = saved;
            if (savedId !== id || !identifier(savedVersion) || !decisions.has(decision) ||
                !Number.isSafeInteger(decidedAt) || decidedAt < 0) {
                throw new TypeError("Invalid consent record");
            }
            const record = { id, version: savedVersion, decision, decidedAt };
            return { id, version, status: version === savedVersion ? decision : "outdated", record };
        });
    }

    async function decide(id, version, decision) {
        const definition = purpose(id);
        const { write } = definition;
        if (version !== definition.version || !decisions.has(decision)) {
            throw new TypeError("Expected the current version and an explicit consent decision");
        }
        return run(definition, async () => {
            const record = { id, version, decision, decidedAt: Date.now() };
            await write({ ...record });
            return record;
        });
    }

    async function exportData(id) {
        const definition = collection(id);
        const { exportData: read } = definition;
        return run(definition, async () => {
            const data = copyData(await read());
            return { schema: 1, id, exportedAt: Date.now(), data };
        });
    }

    function retention(id) {
        const { retentionDays } = collection(id);
        if (retentionDays === undefined) return null;
        return { days: retentionDays, before: Date.now() - retentionDays * day };
    }

    async function erase(id, options, expiredOnly) {
        const definition = collection(id);
        if (!options || !owns(options, "confirm") || options.confirm !== true) {
            throw new Error("Explicit confirmation required");
        }
        const { deleteData, deleteBefore } = definition;
        const policy = expiredOnly ? retention(id) : null;
        if (expiredOnly && !policy) throw new Error("No retention policy for this collection");
        return run(definition, async () => {
            const deleted = policy ? await deleteBefore(policy.before) : await deleteData();
            if (!Number.isSafeInteger(deleted) || deleted < 0) {
                throw new TypeError("Deletion hook must report the number of deleted records");
            }
            return { id, deleted, before: policy?.before ?? null };
        });
    }

    return {
        consent, decide, exportData, retention,
        deleteData: (id, options) => erase(id, options, false),
        purgeExpired: (id, options) => erase(id, options, true)
    };
}
