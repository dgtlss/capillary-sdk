const kinds = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError",
    "URIError", "EvalError", "AggregateError", "DOMException"]);

// Rejections can carry arbitrary objects, including throwing getters.
function readString(value, key) {
    try {
        const field = value?.[key];
        return typeof field === "string" ? field : "";
    } catch {
        return "";
    }
}

export function createCrashReporter({ capacity = 20, includeDetails = false } = {}) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) {
        throw new RangeError("Expected a capacity from 1 to 200");
    }
    if (typeof includeDetails !== "boolean") throw new TypeError("Expected a boolean for includeDetails");
    const records = [];
    let listening = null;

    function record(source, reason, fallback = "") {
        const name = readString(reason, "name");
        const report = { time: new Date().toISOString(), source, kind: kinds.has(name) ? name : "Unknown" };
        if (includeDetails) {
            const message = typeof reason === "string" ? reason : readString(reason, "message");
            report.message = (message || fallback).slice(0, 1024);
            report.stack = readString(reason, "stack").slice(0, 8192);
        }
        if (records.length === capacity) records.shift();
        records.push(report);
    }

    function onError(event) {
        record("error", event.error, includeDetails ? readString(event, "message") : "");
    }
    function onRejection(event) {
        record("unhandledrejection", event.reason);
    }

    return {
        start(target = globalThis) {
            if (listening === target && listening !== null) return;
            if (listening) throw new Error("Stop the reporter before switching targets");
            if (typeof target?.addEventListener !== "function" ||
                typeof target.removeEventListener !== "function") {
                throw new TypeError("Expected an event target");
            }
            target.addEventListener("error", onError);
            try {
                target.addEventListener("unhandledrejection", onRejection);
                listening = target;
            } catch (error) {
                target.removeEventListener("error", onError);
                throw error;
            }
        },
        stop() {
            if (!listening) return;
            listening.removeEventListener("error", onError);
            listening.removeEventListener("unhandledrejection", onRejection);
            listening = null;
        },
        capture(reason) { record("manual", reason); },
        reports: () => records.map(report => ({ ...report })),
        clear() { records.length = 0; }
    };
}
