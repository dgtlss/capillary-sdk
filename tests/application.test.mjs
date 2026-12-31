import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source = readFileSync(new URL("../renderer/application.js", import.meta.url), "utf8");
const {checkpoint} = await import("data:text/javascript," + encodeURIComponent(source));

test("checkpoints isolate mutable values, validate on read and recover after failure", async () => {
  let disk = {version: 2, value: {open: true}};
  const store = {
    async get() { return disk; },
    async set(key, value) {
      if (!value.value.open) throw Error("disk full");
      disk = value;
    },
    async remove() { disk = null; }
  };
  const prefs = checkpoint("prefs", 1, v => typeof v?.open === "boolean", store);
  assert.equal(await prefs.restore(), null);
  disk = {version: 1, value: {open: "true"}};
  assert.equal(await prefs.restore(), null);
  await assert.rejects(prefs.save(null));
  const bad = prefs.save({open: false});
  const value = {open: true};
  const good = prefs.save(value);
  value.open = false;
  await assert.rejects(bad, /disk full/);
  assert.deepEqual(await prefs.restore(), {open: true});
  await good;
  await prefs.clear();
  assert.equal(await prefs.restore(), null);
});
