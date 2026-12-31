export function createAnalytics(events) {
    if (!Array.isArray(events) || events.length === 0 || events.length > 128) {
        throw new RangeError("Provide 1 to 128 event names");
    }
    const counts = new Map();
    for (const name of events) {
        if (typeof name !== "string" || !/^[a-z][a-z0-9_.-]{0,63}$/.test(name) || counts.has(name)) {
            throw new TypeError("Expected unique lowercase event names");
        }
        counts.set(name, 0);
    }
    let enabled = false;

    function reset() {
        for (const name of counts.keys()) counts.set(name, 0);
    }

    return {
        get enabled() { return enabled; },
        optIn() { enabled = true; },
        optOut() {
            enabled = false;
            reset();
        },
        track(name) {
            if (!enabled || !counts.has(name)) return false;
            const count = counts.get(name);
            if (count === Number.MAX_SAFE_INTEGER) return false;
            counts.set(name, count + 1);
            return true;
        },
        snapshot() { return Object.fromEntries(counts); },
        reset
    };
}
