import assert from "node:assert/strict";
import { createLogger } from "../renderer/index.js";

const log = createLogger({ capacity: 2, redact: ["email"] });
assert.equal(log.debug("filtered"), false);
assert.equal(log.info("start"), true);
const fields = { code: 404, token: "private", Email: "private", api_key: "private" };
log.warn("missing\nfile", fields);
fields.code = 500;
log.error("failed", { ok: false, cause: null });
const entries = log.entries();
assert.deepEqual(entries.map(e => e.level), ["warn", "error"]);
assert.deepEqual(entries[0].fields, {
    code: 404, token: "[redacted]", Email: "[redacted]", api_key: "[redacted]"
});
assert.ok(!log.toJSONLines().includes("private"));
assert.deepEqual(log.toJSONLines().trim().split("\n").map(line => JSON.parse(line)), entries);
entries[0].fields.code = 0;
assert.equal(log.entries()[0].fields.code, 404);
assert.throws(() => log.error("bad", { nested: {} }), TypeError);
assert.throws(() => log.info("bad", { n: NaN }), TypeError);
assert.equal(log.entries().length, 2);
log.clear();
assert.equal(log.toJSONLines(), "");
log.info("a".repeat(2049), { key: "a".repeat(513) });
assert.equal(log.entries()[0].message.length, 2048);
assert.equal(log.entries()[0].fields.key.length, 512);
assert.throws(() => createLogger({ capacity: 0 }), RangeError);
assert.throws(() => createLogger({ level: "trace" }), TypeError);
