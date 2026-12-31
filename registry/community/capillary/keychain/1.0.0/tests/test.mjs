import assert from "node:assert/strict";
import { keychain } from "../renderer/index.js";

const entries = new Map();
const desktop = { secure: {
  async get(key) { return entries.get(key) ?? null; },
  async set(key, value) { entries.set(key, value); },
  async remove(key) { entries.delete(key); },
} };
const personal = keychain("personal", desktop);
const work = keychain("work", desktop);
for (const bad of ["", "ns.sub", "a\n", "a".repeat(121), 42]) {
  assert.throws(() => keychain(bad, desktop), TypeError);
  await assert.rejects(personal.set(bad, "value"), TypeError);
}
await assert.rejects(work.set("token", 5), TypeError);
assert.equal(entries.size, 0);
await work.set("token", "abc");
assert.equal(entries.get("keychain.work.token"), "abc");
assert.equal(await personal.get("token"), null);
await personal.set("token", "");
assert.equal(await personal.get("token"), "");
await work.set("token", "updated");
await personal.remove("token");
assert.equal(await personal.get("token"), null);
assert.equal(await work.get("token"), "updated");
desktop.secure.get = async () => { throw new Error("Denied"); };
await assert.rejects(work.get("token"), /Denied/);
