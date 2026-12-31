import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const install = readFileSync(new URL("../renderer/bridge.js", import.meta.url), "utf8");
function load(postMessage = () => '{"ok":true,"value":null}') {
  const context = { webkit: { messageHandlers: { capillary: { postMessage } } }, TextEncoder };
  vm.runInNewContext(install, context)({ window: "main", app: { name: "Test" } });
  return context;
}

test("serializes data and returns typed JSON", async () => {
  const { capillary } = load(async (request) => {
    assert.equal(request, 'hello\n{"name":"Line 1\\n🍋"}');
    return '{"ok":true,"value":42}';
  });
  assert.equal(await capillary.invoke("hello", { name: "Line 1\n🍋" }), 42);
  assert.equal(capillary.window.id, "main");
  assert.throws(() => { capillary.app.name = "renamed"; });
});

test("bad arguments never cross the bridge", async () => {
  let calls = 0;
  const { capillary } = load(() => calls++);
  const circle = {};
  circle.self = circle;
  for (const [name, value] of [["x\ny", 1], ["x", 3n], ["x", circle], ["x", () => {}]]) {
    await assert.rejects(capillary.invoke(name, value), { code: "invalid_argument" });
  }
  await assert.rejects(capillary.invoke("x", "🍋".repeat(262144)), { code: "too_large" });
  assert.equal(calls, 0);
});

test("structured native failures and broken transports reject", async () => {
  const denied = load(() => '{"ok":false,"error":{"code":"forbidden","message":"No."}}');
  await assert.rejects(denied.capillary.clipboard.readText(), { code: "forbidden", message: "No." });
  await assert.rejects(load(() => "oops").capillary.invoke("hello"), { code: "transport" });
});

test("subscriptions support once, independent removal and resubscription", () => {
  const { capillary, __capillaryDeliver: send } = load();
  const seen = [];
  const off = capillary.on("count", (x) => seen.push(x));
  capillary.once("count", (x) => seen.push(10 * x));
  send("count", "1");
  send("count", "2");
  off();
  capillary.on("count", (x) => seen.push(20 * x));
  off();
  send("count", "3");
  assert.deepEqual(seen, [1, 10, 2, 60]);
});

test("store preserves strings, objects and missing values", async () => {
  const keys = new Map();
  const { capillary } = load((line) => {
    const [method, arg] = line.split("\n");
    const payload = JSON.parse(arg);
    if (method === "cap.store.set") keys.set(payload.key, payload.value);
    if (method === "cap.store.remove") keys.delete(payload);
    return JSON.stringify({ ok: true, value: keys.get(payload) ?? null });
  });
  await capillary.store.set("x", { text: "hello" });
  assert.equal((await capillary.store.get("x")).text, "hello");
  await capillary.store.remove("x");
  assert.equal(await capillary.store.get("x"), null);
});

test("damaged JSON is a storage error and is never treated as an empty store", async () => {
  const { capillary } = load(() => JSON.stringify({ ok: true, value: '{"interrupted":' }));
  await assert.rejects(capillary.store.get("library"), { name: "CapillaryError", code: "storage" });
});

test("an old unsubscribe cannot remove a later registration of the same handler", () => {
  const { capillary, __capillaryDeliver: send } = load();
  const seen = [];
  const handler = value => seen.push(value);
  const old = capillary.on("change", handler);
  const anchor = capillary.on("change", () => {});
  old();
  const current = capillary.on("change", handler);
  old();
  send("change", "2");
  current();
  anchor();
  assert.deepEqual(seen, [2]);
});

function windowsBridge() {
  const transport = readFileSync(new URL("../native/windows/transport.js", import.meta.url), "utf8");
  const sent = [];
  let receive;
  const webview = {
    addEventListener(_, handler) { receive = (data) => handler({ data }); },
    postMessage(item) { sent.push(item); },
  };
  const context = { TextEncoder, chrome: { webview }, crypto: { randomUUID: () => "doc" },
                    location: { origin: "https://capillary.invalid" } };
  context.window = context.top = context;
  vm.runInNewContext(`((metadata)=>{\n${transport}\n${install}\n(metadata);\n})`, context)(
    { window: "main", app: { platform: "windows" } });
  return { context, webview, receive, sent };
}

test("WebView2 routes replies by document and request, and delivers events", async () => {
  const { context, sent, receive } = windowsBridge();
  const a = context.capillary.invoke("read");
  const b = context.capillary.invoke("change", 1);
  assert.equal(sent[1].line, "change\n1");
  receive({ ...sent[0], documentId: "old", reply: '{"ok":true,"value":100}' });
  receive({ ...sent[1], reply: '{"ok":true,"value":1}' });
  receive({ ...sent[0], reply: '{"ok":true,"value":0}' });
  assert.deepEqual(await Promise.all([a, b]), [0, 1]);
  let observed;
  context.capillary.once("changed", value => { observed = value; });
  receive({ event: "changed", json: "42" });
  assert.equal(observed, 42);
});

test("WebView2 limits outstanding requests and releases slots after replies and failures", async () => {
  const { context: { capillary }, sent, receive, webview } = windowsBridge();
  const send = webview.postMessage;
  webview.postMessage = () => { throw new Error("Closed"); };
  await assert.rejects(capillary.invoke("read"), { code: "transport" });
  webview.postMessage = send;
  const requests = Array.from({ length: 64 }, () => capillary.invoke("read"));
  await assert.rejects(capillary.invoke("read"), { code: "busy" });
  assert.equal(sent.length, 64);
  const answer = request => receive({ ...request, reply: '{"ok":true,"value":1}' });
  answer(sent.shift());
  requests.push(capillary.invoke("read"));
  assert.equal(sent.length, 64);
  sent.forEach(answer);
  assert.ok((await Promise.all(requests)).every(value => value === 1));
});

test("settings serialize changes and preserve the last valid version on error", async () => {
  let saved = JSON.stringify({ version: 1, value: 5 });
  const { capillary: c } = load(line => {
    const [method, arg] = line.split("\n");
    if (method === "cap.store.set") saved = JSON.parse(arg).value;
    return JSON.stringify({ ok: true, value: method === "cap.store.get" ? saved : null });
  });
  const opts = { defaults: { n: 0 }, version: 2, validate: value => Number.isInteger(value.n) };
  await assert.rejects(c.settings("prefs", opts).get(), { code: "settings" });
  assert.equal(JSON.parse(saved).version, 1);
  opts.migrations = { 2: n => ({ n }) };
  const settings = c.settings("prefs", opts);
  assert.equal((await settings.get()).n, 5);
  assert.equal(JSON.parse(saved).version, 2);
  const inc = ({ n }) => ({ n: n + 1 });
  await Promise.all([settings.update(inc), c.settings("prefs", opts).update(inc)]);
  await assert.rejects(settings.set({ n: "broken" }), { code: "settings" });
  await assert.rejects(c.settings("prefs", { defaults: 1 }).get(), { code: "settings" });
  assert.equal((await settings.get()).n, 7);
  assert.equal((await settings.reset()).n, 0);
});

test("a newer publication beats a delayed read, with independent disposal and published null", async () => {
  const reads = [];
  const {capillary, __capillaryDeliver: deliver} = load(request => {
    assert.equal(request, 'cap.state.read\n"rows"');
    return new Promise(resolve => reads.push(value => resolve(JSON.stringify({ok:true,value}))));
  });
  const values = [], rows = capillary.state("rows");
  const off = rows.subscribe(value => values.push(value));
  const cancelled = rows.subscribe(() => assert.fail("disposed"));
  cancelled();
  deliver("cap.state.rows", JSON.stringify({key:"rows",version:2,json:"null"}));
  for (const resolve of reads.splice(0)) resolve({key:"rows",version:1,json:"42"});
  await new Promise(resolve => setImmediate(resolve));
  off();
  deliver("cap.state.rows", JSON.stringify({key:"rows",version:3,json:"true"}));
  assert.deepEqual(values,[null]);
  const result = rows.get();
  reads.shift()(null);
  assert.equal(await result, undefined);
});

test("batches use one request and reject native commands locally", async () => {
  let count = 0;
  const {capillary} = load(request => {
    count++;
    assert.deepEqual(JSON.parse(request.split("\n")[1]), [{name:"read",data:"null"},{name:"step",data:"1"}]);
    return '{"ok":true,"value":{"items":[1,{"ok":false,"error":{"code":"stop"}}],"errors":[1]}}';
  });
  assert.equal((await capillary.batch([["read"],["step",1]]))[1].error.code,"stop");
  await assert.rejects(capillary.batch([["cap.batch"]]), {code:"forbidden"});
  await assert.rejects(capillary.batch(Array(65).fill(["read"])), {code:"invalid_argument"});
  assert.equal(count,1);
});

test("file import requests no path and preserves cancellation", async () => {
  const { capillary } = load(request => {
    assert.equal(request, "cap.dialog.importFile\nnull");
    return '{"ok":true,"value":null}';
  });
  assert.equal(await capillary.dialog.importFile(), null);
});

test("ordinary argument-free groups encode every occurrence in one message", async () => {
  const {capillary} = load(line => {
    assert.equal(line, 'cap.values\n"tick reset tick"');
    return JSON.stringify({ok:true, value:{items:[1,0,1], errors:[]}});
  });
  const results = await capillary.batch([["tick"],["reset",null],["tick",undefined]]);
  assert.deepEqual(Array.from(results, r => r.value), [1,0,1]);
  await assert.rejects(capillary.batch([["tick reset"]]), {code:"invalid_argument"});
});

test("the batch encoder captures arguments before subsequent entries can change them", async () => {
  const {capillary} = load(line => {
    assert.deepEqual(JSON.parse(line.split("\n")[1]), [
      {name:"save", data:'{"amount":4}'}, {name:"reset", data:"null"}
    ]);
    return JSON.stringify({ok:true,value:{items:[null,0], errors:[]}});
  });
  const item = {amount:4};
  const commands = [["save",item]];
  Object.defineProperty(commands, 1, {get() { item.amount=9; return ["reset"]; }});
  await capillary.batch(commands);
});

test("packed batches distinguish error-shaped values from failed commands", async () => {
  const failure = {ok:false, error:{code:"no", message:"Denied"}};
  const items = [failure, failure, null, false, [3], failure];
  const {capillary} = load(() => JSON.stringify({ok:true, value:{items, errors:[0,5]}}));
  const actual = await capillary.batch(items.map(() => ["get"]));
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), [
    failure, {ok:true, value:failure}, {ok:true, value:null}, {ok:true, value:false},
    {ok:true, value:[3]}, failure
  ]);
});

test("packed batches reject invalid error positions and lengths without retrying", async () => {
  const failed = {ok:false, error:{code:"no"}};
  for (const errors of [[1,0], [0,0], [-1], [2], ["1"], null]) {
    let calls = 0;
    const {capillary} = load(() => {
      ++calls;
      return JSON.stringify({ok:true, value:{items:[failed,failed], errors}});
    });
    await assert.rejects(capillary.batch([["read"],["read"]]), {code:"protocol"});
    assert.equal(calls, 1);
  }
  for (const value of [{items:[0],errors:[]}, {items:[0,null],errors:[1]}]) {
    const {capillary} = load(() => JSON.stringify({ok:true, value}));
    await assert.rejects(capillary.batch([["read"],["read"]]), {code:"protocol"});
  }
});
