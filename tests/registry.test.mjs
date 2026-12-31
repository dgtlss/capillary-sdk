import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";

const index = JSON.parse(readFileSync(new URL("../registry/index.json", import.meta.url)));
async function load(name) {
  const {version} = index.plugins.find(item => item.name === name);
  const file = new URL(`../registry/plugins/${name}/${version}/index.js`, import.meta.url);
  return import("data:text/javascript," + encodeURIComponent(readFileSync(file, "utf8")));
}

test("auth exchanges a one-time code and verifies and revokes a host-specific session", async () => {
  const {auth} = await load("auth");
  const secrets = new Map();
  const calls = [];
  const desktop = {
    secure: {get: key => secrets.get(key) ?? null, set: (key, value) => secrets.set(key, value),
      remove: key => secrets.delete(key)},
    http: {request(url, {method, contentType, body}) {
      assert.equal(method, "POST");
      assert.equal(contentType, "application/json");
      calls.push([url, JSON.parse(body)]);
      return url.endsWith("/exchange") ? {status: 200, body: '{"token":"sample"}'} : {status: 204};
    }},
  };
  for (const host of ["http://test", "example.com/", "user@example.com", "a..b", "-bad", "a:8080", "a?b"])
    assert.throws(() => auth(host, desktop), TypeError);
  const session = auth("login.example", desktop);
  assert.equal(await session.signedIn(), false);
  await session.signIn("once");
  assert.deepEqual([...secrets.values()], ["sample"]);
  assert.equal(await auth("other.example", desktop).signedIn(), false);
  assert.equal(await session.signedIn(), true);
  await session.signOut();
  assert.equal(secrets.size, 0);
  assert.deepEqual(calls, [
    ["https://login.example/session/exchange", {code: "once"}],
    ["https://login.example/session/verify", {token: "sample"}],
    ["https://login.example/session/revoke", {token: "sample"}],
  ]);
});

test("auth fails closed on invalid replies and forgets the local token on revocation failure", async () => {
  const {auth} = await load("auth");
  let reply;
  let stored = null;
  const session = auth("login.example", {
    secure: {get: () => stored, set: (_, token) => { stored = token; }, remove: () => { stored = null; }},
    http: {request: () => reply},
  });
  for (reply of [{status: 302}, {status: 200, body: "invalid"}, {status: 200, body: '{"token":""}'}]) {
    await assert.rejects(session.signIn("example"), /Sign-in failed|Invalid session/);
    assert.equal(stored, null);
  }
  stored = "expired";
  reply = {status: 401};
  assert.equal(await session.signedIn(), false);
  reply = {status: 500};
  await assert.rejects(session.signedIn(), /500/);
  await assert.rejects(session.signOut(), /500/);
  assert.equal(stored, null);
});

test("SQLite binds collection names, keys and JSON separately and forwards host denials", async () => {
  const {documents} = await load("sqlite");
  const calls = [];
  const db = await documents("Alice's", {sqlite: {query(sql, params) {
    calls.push({sql, params});
    return sql.startsWith("SELECT") ? [{body: '{"done":true}'}] : [];
  }}});
  await db.set("it's", {done: true});
  assert.deepEqual(calls[1].params, ["Alice's", "it's", '{"done":true}']);
  assert.ok(!calls[1].sql.includes("'"));
  assert.deepEqual(await db.get("it's"), {done: true});
  await db.remove("it's");
  assert.deepEqual(calls[3].params, ["Alice's", "it's"]);
  await assert.rejects(documents("test", {sqlite: {query() { throw new Error("forbidden"); }}}), /forbidden/);
});

test("file records preserve JSON null, reject traversal and pass through watch cleanup", async () => {
  const {records} = await load("files");
  const fs = new Map();
  const stop = () => {};
  const files = records("notes", {fs: {
    read: p => fs.get(p) ?? null, write: (p, v) => fs.set(p, v), remove: p => fs.delete(p),
    watch: p => { assert.equal(p, "notes/a.json"); return stop; },
  }});
  for (const name of ["..", "x/a", "a\\b", "con", ".hidden", "C:", "NUL", "a.json"])
    await assert.rejects(files.write(name, {}), TypeError);
  await files.write("a", null);
  assert.equal(fs.get("notes/a.json"), "null");
  assert.equal(await files.read("a"), null);
  assert.equal(await files.watch("a", () => {}), stop);
  await files.remove("a");
  assert.equal(await files.read("a"), undefined);
});

test("notifications share concurrent calls and release failures for retry", async () => {
  const {notifier} = await load("notifications");
  let count = 0;
  const notify = notifier({app: {name: "Notes"}, notifications: {async show(title, message) {
    assert.deepEqual([title, message], ["Notes", "Saved"]);
    if (++count === 1) throw new Error("forbidden");
  }}});
  await assert.rejects(Promise.all([notify("Saved"), notify("Saved")]), /forbidden/);
  await notify("Saved");
  assert.equal(count, 2);
});

test("tray uses only the subscribed menu IDs and returns an unsubscribe function", async () => {
  const {onTray} = await load("tray");
  let handler, count = 0;
  const off = onTray({reset() { count++; }}, {on(event, fn) {
    assert.equal(event, "tray");
    handler = fn;
    return () => { handler = null; };
  }});
  handler("reset");
  handler("unknown");
  handler("__proto__");
  assert.equal(count, 1);
  off();
  assert.equal(handler, null);
});
