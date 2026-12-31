import assert from "node:assert/strict";
import { submit, status } from "../renderer/index.js";

const calls = [];
let reply = { state: "idle" };
globalThis.capillary = { process: { async run(...args) {
  calls.push(args);
  return reply;
} } };
const id = "a".repeat(32);
assert.deepEqual(await status(), reply);
reply = { state: "waiting", id };
assert.deepEqual(await submit(), reply);
assert.deepEqual(calls, [["capillary-jobs", "status"], ["capillary-jobs", "submit"]]);

const job = { id, endpoint: "updates" };
for (const state of ["queued", "running", "retrying", "cancelling", "cancelled"]) {
  reply = { ...job, state, kind: "socket" };
  assert.deepEqual(await status(), { ...job, state });
}
reply = { ...job, kind: "socket", state: "failed", error: "transfer failed" };
assert.deepEqual(await status(), { ...job, state: "failed", error: "transfer failed" });

const success = { ...job, kind: "socket", state: "succeeded", hasResult: true };
const encode = event => Buffer.from(JSON.stringify(event) + "\n").toString("base64");
reply = { ...success, base64: encode({ text: "café\n🚀" }) };
assert.deepEqual(await status(), { ...job, state: "succeeded", message: { text: "café\n🚀" } });
reply = { ...success, base64: encode({ binary: "AP8=" }) };
assert.deepEqual((await status()).message.binary, Uint8Array.of(0, 255));
reply = { ...success, bytes: 65537 };
assert.equal((await status()).message, null);

for (reply of [
  null, { state: "waiting" }, { ...success, kind: "sync" }, { ...success, state: "unknown" },
  { ...success, bytes: 17 }, { ...success, base64: "!" }, { ...success, base64: "/w==" },
  { ...success, base64: encode({ text: 1 }) }, { ...success, base64: encode({ text: "", binary: "" }) },
  { ...success, base64: encode({ binary: "!" }) },
]) await assert.rejects(status());
globalThis.capillary.process.run = async () => { throw new Error("Access denied"); };
await assert.rejects(submit(), /Access denied/);
