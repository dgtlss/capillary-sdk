import assert from "node:assert/strict";
import { createRedactor } from "../renderer/index.js";

const hidden = "[redacted]";
const basic = createRedactor();
assert.deepEqual(basic.redact({ count: 3, ok: false, durationMs: 0.5, status: "private",
    password: "private", "dynamic-private-key": true }), { count: 3, ok: false, durationMs: 0.5, status: hidden });
for (const value of [123456, "private", undefined, Symbol(), 9n, NaN, new Date(), () => 1]) {
    assert.equal(basic.redact(value), hidden);
    assert.deepEqual(basic.logFields(value), {});
}
assert.deepEqual(basic.redact([null, true, 123456, { count: 1 }]), [null, true, hidden, { count: 1 }]);

const fields = ["result", "rows", "phase", "ok", "count", "message", "stack", "access_Token",
    "API-Key", "pin", "Authorization", "Cookie", "password", "client.secret", "sessionId"];
const labels = ["ready"];
const safe = createRedactor({ fields, labels });
fields.push("extra");
labels.push("private");
const input = {
    result: [{ rows: [1, 2, 3], phase: "ready", extra: 2 }, { phase: "private" }],
    count: 0, ok: null, phase: "private"
};
assert.deepEqual(safe.redact(input), {
    result: [{ rows: [1, 2, 3], phase: "ready" }, { phase: hidden }],
    count: 0, ok: null, phase: hidden
});
assert.equal(input.result[1].phase, "private");
assert.deepEqual(safe.logFields(input), { result: hidden, count: 0, ok: null, phase: hidden });
assert.deepEqual(safe.logFields([input]), {});
for (const key of fields.slice(5, -1)) {
    for (const value of ["ready", 123456, { count: 1 }]) {
        assert.deepEqual(safe.redact({ [key]: value }), { [key]: hidden });
    }
}

let reads = 0;
function fail() { reads++; throw new Error("private"); }
const rejected = { get count() { return fail(); }, get stack() { return fail(); },
    get message() { return fail(); }, toJSON: fail, toString: fail };
assert.deepEqual(safe.redact(rejected), { count: hidden, stack: hidden, message: hidden });
assert.deepEqual(safe.error(rejected), { kind: "Unknown", code: null });
const wide = new Proxy({ count: 1 }, { ownKeys: fail });
assert.deepEqual(basic.redact(wide), { count: 1 });
assert.equal(reads, 0);
const proxy = Proxy.revocable({}, {});
proxy.revoke();
assert.deepEqual(safe.error(proxy.proxy), { kind: "Unknown", code: null });
assert.equal(safe.redact(proxy.proxy), hidden);
assert.deepEqual(safe.redact(JSON.parse('{"__proto__":{"count":2},"count":1}')), { count: 1 });
const circular = Object.create(null);
circular.result = circular;
assert.deepEqual(safe.redact(circular), { result: hidden });

assert.deepEqual(safe.error(new TypeError("private")), { kind: "TypeError", code: null });
assert.deepEqual(safe.error({ name: "CapillaryError", code: "forbidden", message: "private" }),
    { kind: "CapillaryError", code: "forbidden" });
assert.deepEqual(safe.error({ name: "private", code: "private" }), { kind: "Unknown", code: null });
assert.deepEqual(safe.error("private"), { kind: "Unknown", code: null });
assert.equal(safe.redact("a".repeat(1_000_000)), hidden);
assert.deepEqual(createRedactor({ maxDepth: 1 }).redact({ status: { count: 2 } }), { status: hidden });
const tiny = createRedactor({ maxNodes: 4 });
assert.deepEqual(tiny.redact([{ count: 1, ok: true }, { count: 2 }]), [{ count: 1, ok: true }]);
assert.deepEqual(tiny.redact(new Array(1_000_000)), [hidden, hidden, hidden]);
assert.deepEqual(tiny.redact({ ok: true }), { ok: true });
for (const opts of [{ fields: ["__proto__"] }, { fields: ["toJSON"] }, { labels: [""] },
    { fields: Array(17) }, { fields: ["a", "a"] }, { labels: ["a".repeat(65)] },
    { labels: Array(65) }, { maxDepth: 9 }, { maxDepth: 0 }, { maxNodes: 513 }, { maxNodes: 1.5 }]) {
    assert.throws(() => createRedactor(opts));
}
