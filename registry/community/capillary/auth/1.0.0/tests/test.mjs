import assert from "node:assert/strict";
import { auth } from "../renderer/index.js";

const host = "login.example.com";
const key = "auth.session." + host;
const entries = new Map();
const calls = [];
let response;
const desktop = {
  secure: {
    async get(k) { return entries.get(k) ?? null; },
    async set(k, v) { entries.set(k, v); },
    async remove(k) { entries.delete(k); },
  },
  http: {
    async request(url, { method, contentType, body }) {
      assert.equal(method, "POST");
      assert.equal(contentType, "application/json");
      calls.push([url, JSON.parse(body)]);
      if (url.endsWith("/revoke")) assert.equal(entries.has(key), false);
      return response;
    },
  },
};
for (const invalid of ["Login.example.com", "host/path", "host:444", "a..b", "aaa@b"]) {
  assert.throws(() => auth(invalid, desktop), TypeError);
}
const session = auth(host, desktop);
assert.equal(await session.signedIn(), false);
await session.signOut();
await assert.rejects(session.signIn(" "), TypeError);
assert.equal(calls.length, 0);

response = { status: 200, body: '{"token":"secret token"}' };
await assert.rejects(session.signIn("code"), { message: "Invalid session token" });
assert.equal(entries.size, 0);
response = { status: 200, body: '{"token":"xyz"}' };
await session.signIn("once");
assert.deepEqual(calls.at(-1), ["https://login.example.com/session/exchange", { code: "once" }]);
assert.deepEqual([...entries], [[key, "xyz"]]);
response = { status: 204 };
assert.equal(await session.signedIn(), true);
assert.deepEqual(calls.at(-1), ["https://login.example.com/session/verify", { token: "xyz" }]);
response = { status: 401 };
assert.equal(await session.signedIn(), false);
response = { status: 503, body: "private details" };
await assert.rejects(session.signedIn(), { message: "Session check failed (HTTP 503)" });
await assert.rejects(session.signOut(), { message: "Revocation failed (HTTP 503)" });
assert.deepEqual(calls.at(-1), ["https://login.example.com/session/revoke", { token: "xyz" }]);
assert.equal(await session.signedIn(), false);
