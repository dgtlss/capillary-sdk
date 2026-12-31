import assert from "node:assert/strict";
import { redis } from "../renderer/index.js";

const calls = [];
let reply;
const desktop = { http: { async request(url, options) {
  calls.push({ url, ...options });
  return reply;
} } };
for (const host of ["http://cache.test", "cache.test:443", "x@cache.test", "cache.test//", "cache.test?",
                    "cache.test#x", "cache.test\n", "cache..test", "cache.test.", "127.1", "-host", ""])
  assert.throws(() => redis(host, desktop), TypeError);

const cache = redis("cache.test", desktop);
for (const key of ["", null, {}]) await assert.rejects(cache.get(key), TypeError);
for (const ttlSeconds of [0, -1, 1.5, "2", NaN, Infinity])
  await assert.rejects(cache.set("a", "b", { ttlSeconds }), RangeError);
await assert.rejects(cache.set("a", 42), TypeError);
assert.equal(calls.length, 0);

for (const [invoke, command, result] of [
  [() => cache.get("k"), ["GET", "k"], null],
  [() => cache.get("k"), ["GET", "k"], "é"],
  [() => cache.set("k", ""), ["SET", "k", ""], "OK"],
  [() => cache.set("k?/", "x\ny", { ttlSeconds: 5 }), ["SET", "k?/", "x\ny", "EX", 5], "OK"],
  [() => cache.del("k"), ["DEL", "k"], 1],
  [() => cache.del("missing"), ["DEL", "missing"], 0],
]) {
  reply = { status: 200, body: JSON.stringify({ result }) };
  assert.equal(await invoke(), result);
  assert.deepEqual(calls.pop(), {
    url: "https://cache.test/", method: "POST", contentType: "application/json", body: JSON.stringify(command),
  });
}
for (const status of [301, 403, 500]) {
  reply = { status, body: '{"result":"OK"}' };
  await assert.rejects(cache.set("k", "v"), new RegExp("HTTP " + status));
}
reply = { status: 200, body: '{"error":"server detail"}' };
await assert.rejects(cache.get("k"), { message: "Redis command failed" });
for (const body of ["invalid", "null", "{}", '{"result":42}']) {
  reply = { status: 200, body };
  await assert.rejects(cache.get("k"), /Invalid Redis gateway/);
}
desktop.http.request = async () => { throw new Error("Access denied"); };
await assert.rejects(cache.get("k"), /Access denied/);
