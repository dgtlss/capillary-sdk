const mask = "[redacted]";
const sensitive = /pass|pwd|secret|token|auth|cookie|credential|session|key|pin|otp|bearer|header|stack|message|email|phone|address|url|uri/i;
const errorKinds = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError",
    "URIError", "EvalError", "AggregateError", "DOMException", "CapillaryError"]);
const bridgeCodes = new Set(["forbidden", "invalid_argument", "too_large", "storage", "transport",
    "protocol", "range", "busy", "cancelled", "settings"]);

function names(input, limit) {
    if (!Array.isArray(input) || input.length > limit) throw new RangeError("Too many names");
    const result = new Set();
    for (const name of input) {
        if (typeof name !== "string" || name.length > 64 || !/^[a-zA-Z][a-zA-Z0-9_.-]*$/.test(name)
            || ["constructor", "prototype", "toJSON"].includes(name) || result.has(name)) {
            throw new TypeError("Expected unique diagnostic names");
        }
        result.add(name);
    }
    return result;
}

// Do not stringify a rejection or ask it for its message or stack.
function error(reason) {
    if (reason && typeof reason === "object") {
        try {
            const name = Object.getOwnPropertyDescriptor(reason, "name")
                ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(reason) ?? {}, "name");
            const kind = typeof name?.value === "string" && name.value.length <= 32 && errorKinds.has(name.value)
                ? name.value : "Unknown";
            const code = Object.getOwnPropertyDescriptor(reason, "code")?.value;
            return { kind, code: typeof code === "string" && code.length <= 32 && bridgeCodes.has(code) ? code : null };
        } catch { /* A proxy may reject inspection. */ }
    }
    return { kind: "Unknown", code: null };
}

export function createRedactor({
    fields = ["count", "ok", "durationMs", "status"], labels = [], maxDepth = 4, maxNodes = 128
} = {}) {
    const selected = names(fields, 16);
    const text = names(labels, 64);
    if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 8 ||
        !Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 512) {
        throw new RangeError("Expected maxDepth 1–8 and maxNodes 1–512");
    }

    function copy(input, flat) {
        let remaining = maxNodes;
        const ancestors = new Set();

        function visit(value, depth, selectedNumber) {
            remaining--;
            if (value === null || typeof value === "boolean") return value;
            if (Number.isFinite(value) && selectedNumber) return value;
            if (typeof value === "string" && value.length <= 64 && text.has(value)) return value;
            if (typeof value !== "object" || depth >= maxDepth || (flat && depth > 0)
                || ancestors.has(value)) return mask;

            ancestors.add(value);
            try {
                if (Array.isArray(value)) {
                    if (flat) return mask;
                    const result = [];
                    const length = Object.getOwnPropertyDescriptor(value, "length").value;
                    for (let index = 0; index < length && remaining > 0; index++) {
                        const item = Object.getOwnPropertyDescriptor(value, index);
                        result.push(visit(item?.value, depth + 1, selectedNumber));
                    }
                    return result;
                }
                const proto = Object.getPrototypeOf(value);
                if (proto !== null && proto !== Object.prototype) return mask;
                const result = {};
                // Probe only configured names, even for very wide objects and dynamic keys.
                for (const key of selected) {
                    if (!remaining) break;
                    const field = Object.getOwnPropertyDescriptor(value, key);
                    if (!field?.enumerable) continue;
                    const hidden = sensitive.test(key.replace(/[_.-]/g, ""));
                    result[key] = visit(hidden ? undefined : field.value, depth + 1, true);
                }
                return result;
            } catch {
                return mask;
            } finally {
                ancestors.delete(value);
            }
        }

        const result = visit(input, 0, false);
        return flat && (result === null || typeof result !== "object") ? {} : result;
    }

    return {
        redact: value => copy(value, false),
        logFields: value => copy(value, true),
        error
    };
}
