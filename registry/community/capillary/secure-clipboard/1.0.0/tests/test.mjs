import assert from "node:assert/strict";
import { secureClipboard } from "../renderer/index.js";

const page = new EventTarget();
globalThis.addEventListener = page.addEventListener.bind(page);
globalThis.removeEventListener = page.removeEventListener.bind(page);
let text = null;
let reads = 0;
const writes = [];
const clipboard = {
  async readText() { reads++; return text; },
  async writeText(value) { writes.push(value); text = value; },
};
const first = secureClipboard({ clipboard });
const second = secureClipboard({ clipboard });
for (const invalid of ["", "a\0b", "\ud800", null, 12])
  await assert.rejects(first.copy(invalid), TypeError);
for (const invalid of [0, -1, 1.2, "2000", Infinity, 300001])
  await assert.rejects(first.copy("test", invalid), RangeError);
assert.equal(reads + writes.length, 0);
assert.equal(await first.clear(), "idle");
const timed = await first.copy("🔒", 5);
assert.equal(text, "🔒");
assert.equal(await timed.done, "cleared");
assert.equal(text, "");

const replaced = await first.copy("test", 5);
text = "new clipboard data";
assert.equal(await replaced.done, "changed");
assert.equal(text, "new clipboard data");
const image = await first.copy("test");
text = null;
assert.equal(await first.clear(), "changed");
assert.equal(await image.done, "changed");
assert.deepEqual(writes, ["🔒", "", "test", "test"]);

// Multiple handles, identical text, and a failed replacement.
const [old, current] = await Promise.all([first.copy("sample", 2), second.copy("sample")]);
assert.equal(await old.done, "superseded");
assert.equal(await first.clear(), "idle");
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(text, "sample");
const { readText, writeText } = clipboard;
const denied = async () => { throw new Error("Denied"); };
clipboard.writeText = denied;
await assert.rejects(first.copy("other"), /Denied/);
clipboard.writeText = writeText;
assert.equal(await second.clear(), "cleared");
assert.equal(await current.done, "cleared");

clipboard.readText = denied;
await assert.rejects(first.copy("test"), /Denied/);
assert.equal(text, "");
clipboard.readText = readText;
const inaccessible = await first.copy("test", 5);
clipboard.readText = denied;
assert.equal(await inaccessible.done, "failed");
assert.equal(text, "test");
clipboard.readText = readText;
const locked = await first.copy("test");
clipboard.writeText = denied;
assert.equal(await first.clear(), "failed");
assert.equal(await locked.done, "failed");
clipboard.writeText = writeText;
assert.equal(await first.clear(), "idle");
assert.equal(text, "test");

// A copy requested while an older expiry read is in flight runs after its clear.
const slow = await first.copy("test");
let release;
clipboard.readText = () => new Promise(resolve => { release = resolve; });
const clearing = first.clear();
await Promise.resolve();
clipboard.readText = readText;
const copying = second.copy("next");
release("test");
assert.equal(await clearing, "cleared");
assert.equal(await slow.done, "cleared");
const last = await copying;
assert.equal(text, "next");
page.dispatchEvent(new Event("pagehide"));
assert.equal(await last.done, "cleared");
assert.equal(await second.dispose(), "cleared");
await assert.rejects(second.copy("test"), /disposed/);

const closing = await first.copy("final");
text = "unrelated";
assert.equal(await first.dispose(), "changed");
assert.equal(await closing.done, "changed");
assert.equal(text, "unrelated");
await assert.rejects(first.copy("test"), /disposed/);

// Hiding the page during a native write queues cleanup after its reply.
let started, respond;
const writing = new Promise(resolve => { started = resolve; });
const reply = new Promise(resolve => { respond = resolve; });
clipboard.writeText = async value => {
  if (value) {
    started();
    await reply;
  }
  text = value;
};
const transient = secureClipboard({ clipboard });
const inFlight = transient.copy("pending");
await writing;
page.dispatchEvent(new Event("pagehide"));
respond();
assert.equal(await (await inFlight).done, "cleared");
assert.equal(text, "");
await assert.rejects(transient.copy("later"), /disposed/);
