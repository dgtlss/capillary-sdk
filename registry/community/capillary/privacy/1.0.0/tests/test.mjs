import assert from "node:assert/strict";
import { createPrivacy } from "../renderer/index.js";

let saved = null;
let reads = 0, writes = 0;
const purpose = {
    id: "history", version: "v1",
    read() { reads++; return saved; },
    async write(record) { writes++; saved = record; }
};
const v1 = createPrivacy({ purposes: [purpose] });
assert.equal(reads + writes, 0);
assert.deepEqual(await v1.consent("history"), { id: "history", version: "v1", status: "missing", record: null });
await assert.rejects(v1.decide("history", "v1", true));
await assert.rejects(v1.decide("history", "v0", "granted"));
await assert.rejects(v1.decide("other", "v1", "granted"));
await assert.rejects(v1.consent("constructor"));
assert.equal(writes, 0);
purpose.version = "v2";
const record = await v1.decide("history", "v1", "granted");
assert.deepEqual(record, saved);
assert.ok(Number.isSafeInteger(record.decidedAt));
record.decision = "denied";
const granted = await v1.consent("history");
assert.equal(granted.status, "granted");
granted.record.decision = "denied";
const v2 = createPrivacy({ purposes: [purpose] });
const stale = await v2.consent("history");
assert.equal(stale.status, "outdated");
assert.equal(stale.version, "v2");
assert.equal(stale.record.decision, "granted");
assert.equal(writes, 1);
for (const decision of ["denied", "granted", "withdrawn"]) {
    await v2.decide("history", "v2", decision);
    assert.equal((await v2.consent("history")).status, decision);
}
const previous = saved;
for (const invalid of [undefined, {}, false, Object.create(previous), { ...previous, id: "other" }, { ...previous, version: "" },
    { ...previous, decision: "yes" }, { ...previous, decidedAt: -1 }]) {
    saved = invalid;
    await assert.rejects(v2.consent("history"), TypeError);
}
assert.equal(writes, 4);
const failing = createPrivacy({ purposes: [{
    ...purpose, read() { throw Error("unreadable"); }, write() { throw Error("write failed"); }
}] });
await assert.rejects(failing.consent("history"), /unreadable/);
await assert.rejects(failing.decide("history", "v2", "granted"), /write failed/);

let data = [{ query: "a", when: 0 }, { query: "b", when: Date.now() }];
const calls = [];
const collection = {
    id: "recent",
    retentionDays: 30,
    exportData() { calls.push("export"); return data; },
    deleteData() { calls.push("delete"); return data.splice(0).length; },
    async deleteBefore(before) {
        calls.push(before);
        const old = data.length;
        data = data.filter(row => row.when >= before);
        return old - data.length;
    }
};
const plain = { id: "other", deleteData: () => 0, exportData: () => null };
const privacy = createPrivacy({ collections: [collection, plain] });
assert.equal(privacy.retention("other"), null);
assert.throws(() => privacy.retention("missing"));
await assert.rejects(privacy.exportData("missing"));
await assert.rejects(privacy.deleteData("missing", { confirm: true }));
await assert.rejects(privacy.purgeExpired("other", { confirm: true }), /No retention/);
for (const options of [undefined, true, {}, Object.create({ confirm: true }), { confirm: false }, { confirm: "yes" }]) {
    await assert.rejects(privacy.deleteData("recent", options));
    await assert.rejects(privacy.purgeExpired("recent", options));
}
assert.deepEqual(calls, []);
const copy = await privacy.exportData("recent");
assert.equal(copy.schema, 1);
assert.deepEqual(JSON.parse(JSON.stringify(copy)).data, data);
copy.data[0].query = "updated";
assert.equal(data[0].query, "a");
const policy = privacy.retention("recent");
assert.equal(policy.days, 30);
assert.ok(policy.before >= copy.exportedAt - 30 * 86_400_000);
const expired = await privacy.purgeExpired("recent", { confirm: true });
assert.equal(expired.deleted, 1);
assert.ok(expired.before >= policy.before && expired.before <= Date.now() - 30 * 86_400_000);
assert.deepEqual(data.map(row => row.query), ["b"]);
assert.deepEqual(await privacy.deleteData("recent", { confirm: true }), { id: "recent", deleted: 1, before: null });
assert.deepEqual(data, []);
assert.deepEqual(calls, ["export", expired.before, "delete"]);

const cyclic = {};
cyclic.self = cyclic;
for (const bad of [cyclic, new Date(), [1, undefined], { x: NaN }, 42n]) {
    const invalid = createPrivacy({ collections: [{ ...plain, exportData: () => bad }] });
    await assert.rejects(invalid.exportData("other"), TypeError);
}
const invalidCount = createPrivacy({ collections: [{ ...plain, deleteData: () => false }] });
await assert.rejects(invalidCount.deleteData("other", { confirm: true }), TypeError);

let release;
const slow = createPrivacy({ collections: [
    { ...plain, exportData: () => new Promise(resolve => { release = resolve; }) },
    { ...collection, deleteBefore: async () => { throw Error("storage error"); } }
] });
const pending = slow.exportData("other");
await assert.rejects(slow.deleteData("other", { confirm: true }), /already in progress/);
await assert.rejects(slow.purgeExpired("recent", { confirm: true }), /storage error/);
assert.deepEqual((await slow.exportData("recent")).data, []);
release(null);
await pending;
assert.equal((await slow.deleteData("other", { confirm: true })).deleted, 0);

for (const invalid of [{}, { purposes: [purpose, purpose] }, { collections: [collection, collection] },
    ...[{ id: "" }, { version: 1 }, { read: false }, { write: true }].map(fields => ({ purposes: [{ ...purpose, ...fields }] })),
    ...[{ retentionDays: 0 }, { retentionDays: 1.1 }, { retentionDays: Infinity }, { deleteBefore: undefined },
        { retentionDays: undefined }, { exportData: null }, { deleteData: null }]
        .map(fields => ({ collections: [{ ...collection, ...fields }] }))]) {
    assert.throws(() => createPrivacy(invalid), TypeError);
}
