import assert from "node:assert/strict";
import { createAuditLog } from "../renderer/index.js";

const start = Date.parse("2025-01-01T00:00:00.000Z");
let now = start;
const original = Date.now;
Date.now = () => now;
try {
    const events = ["report.export", "settings.change"];
    const reasons = ["policy"];
    const log = createAuditLog(events, { reasons, capacity: 2, maxAgeMs: 100 });
    events.push("private");
    reasons.push("private");
    assert.equal(log.toJSONLines(), "");
    const first = log.record("report.export", "denied", "policy");
    assert.deepEqual(first, { time: new Date(start).toISOString(), event: "report.export",
        outcome: "denied", reason: "policy" });
    first.reason = "private";
    log.entries()[0].outcome = "private";
    assert.equal(log.entries()[0].reason, "policy");
    for (const args of [["private", "success"], ["report.export", "private"],
        ["report.export", "success", "private"], ["report.export", "success", { token: "private" }]]) {
        assert.throws(() => log.record(...args), e => e instanceof TypeError && !e.message.includes("private"));
    }
    assert.equal(log.entries().length, 1);
    now += 10;
    const second = log.record("settings.change", "success");
    assert.equal(second.reason, null);
    now += 10;
    const third = log.record("report.export", "failure");
    assert.deepEqual(log.entries(), [second, third]);
    const lines = log.toJSONLines();
    assert.ok(lines.endsWith("\n"));
    assert.deepEqual(lines.trim().split("\n").map(line => JSON.parse(line)), [second, third]);

    // Mimic round-tripping through capillary.store's JSON boundary.
    const saved = JSON.parse(JSON.stringify(log.entries()));
    log.clear();
    assert.deepEqual(log.entries(), []);
    saved[0].password = "private";
    log.restore(saved);
    saved[0].event = "private";
    assert.equal(log.toJSONLines(), lines);
    const other = createAuditLog(events, { capacity: 1 });
    other.restore(log.entries());
    assert.deepEqual(other.entries(), [third]);

    let accessed = false;
    for (const invalid of [null, "private", [{}], new Array(1), new Array(1001), [second, null],
        [second, { ...third, reason: "private" }], [second, { ...third, time: "invalid" }],
        [{ ...third, time: new Date(now + 1).toISOString() }], [Object.create(third)],
        [{ ...third, get event() { accessed = true; return "report.export"; } }]]) {
        assert.throws(() => log.restore(invalid), TypeError);
        assert.equal(log.toJSONLines(), lines);
    }
    assert.equal(accessed, false);
    now = start + 110;
    assert.equal(log.prune(), 1);
    assert.equal(log.prune(), 0);
    log.restore([third, second]);
    assert.deepEqual(log.entries(), [third]);
    now += 10;
    assert.equal(log.toJSONLines(), "");
    assert.deepEqual(log.entries(), []);
    log.record("settings.change", "success");
    now += 100;
    log.record("settings.change", "failure");
    assert.equal(log.entries().length, 1);
} finally {
    Date.now = original;
}

for (const invalid of [[], ["bad name"], ["a", "a"], ["one\ntwo"], ["a".repeat(65)],
    [1], Array(129)]) assert.throws(() => createAuditLog(invalid));
for (const options of [{ capacity: 0 }, { capacity: 1001 }, { maxAgeMs: 0 }, { maxAgeMs: NaN },
    { maxAgeMs: 0.1 }, { maxAgeMs: 366 * 86400000 }, { reasons: ["why?"] }]) {
    assert.throws(() => createAuditLog(["settings.change"], options));
}
