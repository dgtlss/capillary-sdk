import assert from "node:assert/strict";
import { biometrics } from "../renderer/index.js";

const reasons = [];
let result = true;
const desktop = {
  app: { platform: "macos" },
  presence: {
    async available() { return result; },
    async verify(reason) { reasons.push(reason); return result; },
  },
};
const check = biometrics(desktop);
assert.equal(check.provider, "touch-id");
assert.equal(await check.available(), true);
assert.deepEqual(reasons, []);
for (const bad of [null, {}, "", "   ", "a\n", "x\0y", "\ud800", "é".repeat(129)])
  await assert.rejects(check.verify(bad), TypeError);
assert.deepEqual(reasons, []);
const first = check.verify("Open vault");
const second = check.verify("Delete vault");
assert.equal(await first, true);
assert.equal(await second, false);
assert.deepEqual(reasons, ["Open vault"]);
result = false;
assert.equal(await check.verify("Open vault"), false);
result = { verified: true };
assert.equal(await check.available(), false);
assert.equal(await check.verify("Open vault"), false);
result = Promise.reject(new Error("forbidden"));
await assert.rejects(check.verify("Open vault"), /forbidden/);
result = true;
assert.equal(await check.verify("é".repeat(128)), true);
desktop.app.platform = "windows";
assert.equal(biometrics(desktop).provider, "windows-hello");
for (const unsupported of [{}, { app: desktop.app }, { ...desktop, app: { platform: "linux" } }]) {
  assert.equal(await biometrics(unsupported).available(), false);
  assert.equal(await biometrics(unsupported).verify("Open vault"), false);
}
