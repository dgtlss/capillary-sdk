import assert from "node:assert/strict";
import { records } from "../renderer/index.js";

const files = new Map();
let listener;
const desktop = { fs: {
  async read(path) { return files.get(path) ?? null; },
  async write(path, text) { files.set(path, text); return null; },
  async remove(path) { files.delete(path); return null; },
  async watch(path, handler) {
    assert.equal(path, "drafts/today.json");
    listener = handler;
    return () => { listener = undefined; };
  },
} };
const drafts = records("drafts", desktop);
for (const invalid of ["", "../escape", "a/b", "con", "lpt2", "A", "a".repeat(64)]) {
  assert.throws(() => records(invalid, desktop), TypeError);
  await assert.rejects(drafts.write(invalid, 1), TypeError);
}
await assert.rejects(drafts.write("today", undefined), TypeError);
assert.equal(files.size, 0);
assert.equal(await drafts.read("today"), undefined);
await drafts.write("today", { body: "été" });
assert.equal(files.get("drafts/today.json"), '{"body":"été"}');
assert.deepEqual(await drafts.read("today"), { body: "été" });
await drafts.write("today", null);
assert.equal(await drafts.read("today"), null);
const events = [];
const stop = await drafts.watch("today", time => events.push(time));
listener(12);
listener(null);
stop();
assert.equal(listener, undefined);
assert.deepEqual(events, [12, null]);
files.set("drafts/today.json", "{");
await assert.rejects(drafts.read("today"), SyntaxError);
await drafts.remove("today");
assert.equal(await drafts.read("today"), undefined);
