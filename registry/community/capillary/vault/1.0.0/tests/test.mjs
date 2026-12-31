import assert from "node:assert/strict";
import { vault, VaultCleanupError } from "../renderer/index.js";

const files = new Map();
const keys = new Map();
const fs = {
  async read(path) { return files.get(path) ?? null; },
  async write(path, text) { files.set(path, text); },
  async remove(path) { files.delete(path); },
};
const secure = {
  async get(name) { return keys.get(name) ?? null; },
  async set(name, value) { keys.set(name, value); },
  async remove(name) { keys.delete(name); },
};
const desktop = { fs, secure };
const a = vault("notes", desktop);
const b = vault("notes", desktop);
const path = "vault/ns-notes/record-draft.json";
const doc = { title: "Résumé ✨", body: ["example", true, null] };

for (const bad of ["", "Name", "a\n", "a/b", "../x", "x".repeat(64), 1]) {
  assert.throws(() => vault(bad, desktop), TypeError);
  await assert.rejects(a.set(bad, "test"), TypeError);
}
await assert.rejects(a.set("draft", undefined), TypeError);
await assert.rejects(a.setBytes("draft", [1]), TypeError);
await assert.rejects(a.setBytes("draft", new Uint8Array(720 * 1024 + 1)), RangeError);
await assert.rejects(a.set("draft", "é".repeat(360 * 1024)), RangeError);
assert.equal(await a.get("draft"), undefined);
assert.equal(await a.getBytes("draft"), undefined);
assert.equal(await a.rotate("draft"), false);
assert.equal(await a.remove("draft"), false);
assert.equal(keys.size + files.size, 0);

// Concurrent first writes and rotation, with independent handles and real AES-GCM.
await Promise.all([a.set("draft", null), b.set("draft", doc), a.rotate("draft")]);
assert.deepEqual(await b.get("draft"), doc);
assert.equal(keys.size, 1);
assert.equal(files.size, 1);
const first = files.get(path);
const [name, secret] = [...keys][0];
assert.ok(!first.includes(doc.title) && !first.includes(secret));
const [version, kid, kind, nonce, data] = JSON.parse(first);
assert.equal(version, 1);
assert.equal(name, "vault.notes.draft." + kid);
assert.equal(Buffer.from(secret, "base64").length, 32);
assert.equal(Buffer.from(nonce, "base64").length, 12);
assert.equal(Buffer.from(data, "base64").length, Buffer.byteLength(JSON.stringify(doc)) + 16);
await assert.rejects(a.getBytes("draft"), TypeError);
assert.equal(await a.rotate("draft"), true);
assert.ok(!keys.has(name));
assert.notEqual(JSON.parse(files.get(path))[3], nonce);
assert.deepEqual(await b.get("draft"), doc);

// Fail closed on an invalid envelope, missing key, modified ciphertext, kind or context.
const good = files.get(path);
const [currentName, currentKey] = [...keys][0];
const fields = JSON.parse(good);
const mutate = (index, value) => JSON.stringify(fields.map((v, i) => i === index ? value : v));
for (const invalid of ["{", "null", good + " ", mutate(0, 2), mutate(1, "../name"),
  mutate(2, "bytes"), mutate(3, "invalid"), mutate(4, data)]) {
  files.set(path, invalid);
  await assert.rejects(a.get("draft"));
  await assert.rejects(a.set("draft", doc));
  await assert.rejects(a.remove("draft"));
  await assert.rejects(a.rotate("draft"));
  assert.equal(files.get(path), invalid);
  assert.equal(keys.size, 1);
}
files.set(path, good);
keys.delete(currentName);
await assert.rejects(a.set("draft", doc), /Missing vault key/);
keys.set(currentName, "invalid");
await assert.rejects(a.get("draft"));
keys.set(currentName, currentKey);
files.set("vault/ns-notes/record-copy.json", good);
keys.set(currentName.replace(".draft.", ".copy."), currentKey);
await assert.rejects(a.get("copy"), { name: "OperationError" });
assert.equal(await vault("other", desktop).get("draft"), undefined);

const input = new Uint8Array([1, 0, 255, 2]);
const writing = a.setBytes("file", input.subarray(1, 3));
input.fill(9);
await writing;
await a.rotate("file");
assert.deepEqual(await b.getBytes("file"), new Uint8Array([0, 255]));
await assert.rejects(a.get("file"), TypeError);
for (const length of [0, 720 * 1024]) {
  const bytes = new Uint8Array(length).fill(127);
  await a.setBytes("file", bytes);
  assert.deepEqual(await a.getBytes("file"), bytes);
}
assert.equal(await a.remove("file"), true);
assert.equal(await b.getBytes("file"), undefined);
await a.set("file", null);
assert.equal(await b.get("file"), null);

const deny = async () => { throw new Error("Denied"); };
const failed = (fileOps, keyOps) => vault("notes", {
  fs: { ...fs, ...fileOps }, secure: { ...secure, ...keyOps },
});
await assert.rejects(failed({}, { set: deny }).set("new", doc), /Denied/);
assert.equal(await a.get("new"), undefined);
await assert.rejects(failed({}, { set: async () => {} }).rotate("draft"), /storage check/);
await assert.rejects(failed({ write: deny }).rotate("draft"), /Denied/);
await assert.rejects(failed({ remove: deny }).remove("draft"), /Denied/);
assert.equal(files.get(path), good);
assert.deepEqual(await a.get("draft"), doc);

// The host may commit even if the reply never reaches this renderer.
const lostReply = failed({ async write(...args) { await fs.write(...args); await deny(); } });
await assert.rejects(lostReply.set("draft", "updated"), /Denied/);
assert.equal(keys.get(currentName), currentKey);
assert.equal(await a.get("draft"), "updated");
const noCleanup = failed({}, { remove: deny });
await assert.rejects(noCleanup.rotate("draft"), VaultCleanupError);
assert.equal(await a.get("draft"), "updated");
await assert.rejects(noCleanup.remove("draft"), VaultCleanupError);
assert.equal(await a.get("draft"), undefined);

const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
try {
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  assert.throws(() => vault("notes", desktop), /requires Web Crypto/);
} finally {
  Object.defineProperty(globalThis, "crypto", descriptor);
}
