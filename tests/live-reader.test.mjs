import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const install = readFileSync(new URL("../renderer/bridge.js", import.meta.url), "utf8");
const ok = value => ({ ok: true, value });
const failure = code => ({ ok: false, error: { code, message: "Failed " + code } });
const entry = (version, value) => ({ key: "rows", version, json: JSON.stringify(value) });
const tick = () => new Promise(resolve => setImmediate(resolve));

function page(reply) {
  const events = new EventTarget(), requests = [];
  const context = {
    TextEncoder,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const transport = {
    async postMessage(line) {
      const [name, json] = line.split("\n");
      const payload = JSON.parse(json);
      requests.push([name, payload]);
      return JSON.stringify(await reply(name, payload));
    },
  };
  vm.runInNewContext(install, context)({ app: {}, window: "main", transport });
  return {
    api: context.capillary, requests,
    send: item => context.__capillaryDeliver("cap.state.rows", JSON.stringify(item)),
    hide: () => events.dispatchEvent(new Event("pagehide")),
  };
}

test("live state shares a frozen snapshot and ignores stale reads and duplicate publications", async () => {
  let finish;
  const { api, requests, send } = page(() => new Promise(resolve => { finish = resolve; }));
  const rows = api.state("rows").live(), seen = [];
  assert.equal(rows.current, undefined);
  assert.equal(rows.version, 0);
  const off = rows.subscribe(value => seen.push(value));
  send(entry(3, [{ id: 42 }]));
  finish(ok(entry(1, [])));
  await rows.ready;
  const snapshot = rows.current;
  assert.equal(rows.version, 3);
  assert.throws(() => { snapshot[0].id = 5; }, TypeError);
  assert.throws(() => { snapshot[0] = null; }, TypeError);
  assert.equal(rows.current[0].id, 42);
  assert.equal(rows.current, snapshot);
  send(entry(3, []));
  send(entry(2, []));
  off();
  const other = [];
  rows.subscribe(value => other.push(value));
  assert.equal(other[0], snapshot);
  send(entry(4, null));
  assert.equal(rows.current, null);
  assert.deepEqual(seen, [snapshot]);
  assert.deepEqual(other, [snapshot, null]);
  assert.deepEqual(requests, [["cap.state.read", "rows"]]);
  rows.dispose();
  rows.dispose();
  send(entry(5, 1));
  assert.equal(rows.current, undefined);
  assert.throws(() => rows.subscribe(() => {}), { code: "cancelled" });
});

test("unpublished live state survives bad events and isolates subscriber failures", async () => {
  const { api, send } = page(() => ok(null));
  const rows = api.state("rows").live(), seen = [], errors = [];
  rows.subscribe(() => { throw Error("sync"); }, e => errors.push(e.message));
  rows.subscribe(async () => { throw Error("async"); }, e => errors.push(e.message));
  rows.subscribe(value => seen.push(value), e => errors.push(e.name));
  await rows.ready;
  assert.deepEqual(seen, []);
  assert.equal(rows.current, undefined);
  send({ ...entry(1, null), json: "{" });
  assert.equal(rows.version, 0);
  assert.equal(errors.pop(), "SyntaxError");
  errors.length = 0;
  send(entry(1, 0));
  await tick();
  assert.deepEqual(errors, ["sync", "async"]);
  assert.deepEqual(seen, [0]);
  assert.equal(rows.current, 0);
});

test("denied initial state reads reject ready, report the error once and stop listening", async () => {
  const { api, send } = page(() => failure("forbidden"));
  const rows = api.state("rows").live(), calls = [];
  rows.subscribe(value => calls.push(value), error => calls.push(error.code));
  await assert.rejects(rows.ready, { code: "forbidden" });
  send(entry(5, "late"));
  assert.deepEqual(calls, ["forbidden"]);
  assert.equal(rows.current, undefined);
});

test("page exit and explicit disposal settle pending reads and suppress late results", async () => {
  for (const exit of ["pagehide", "dispose"]) {
    let finish;
    const old = page(() => new Promise(resolve => { finish = resolve; }));
    const rows = old.api.state("rows").live(), calls = [];
    rows.subscribe(value => calls.push(value), error => calls.push(error.code));
    if (exit === "pagehide") old.hide();
    else rows.dispose();
    await assert.rejects(rows.ready, { code: "cancelled" });
    const fresh = page(() => ok(entry(8, "new"))).api.state("rows").live();
    await fresh.ready;
    finish(exit === "pagehide" ? ok(entry(6, "old")) : failure("forbidden"));
    old.send(entry(7, "old"));
    await tick();
    assert.deepEqual(calls, []);
    assert.equal(rows.current, undefined);
    assert.equal(fresh.current, "new");
    assert.equal(fresh.version, 8);
  }
});

test("readers capture inputs, preserve order, and leave ordinary invoke immediate", async () => {
  const { api, requests } = page((name, payload) =>
    name === "cap.values" ? ok({items: payload.map(call => JSON.parse(call.data)), errors: []}) :
    name === "cap.batch" ? ok(payload.map(call => ok(JSON.parse(call.data)))) : ok("direct"));
  const read = api.reader(["count", "lookup"]);
  const key = { id: 1 };
  const first = read("lookup", key);
  key.id = 2;
  const second = read("count");
  const direct = api.invoke("count");
  assert.deepEqual(requests, [["count", null]]);
  await Promise.resolve();
  const third = read("lookup", 3);
  assert.equal((await first).id, 1);
  assert.equal(await second, null);
  assert.equal(await direct, "direct");
  assert.equal(await third, 3);
  assert.deepEqual(requests.slice(1), [
    ["cap.values", [{ name: "lookup", data: '{"id":1}' }, { name: "count", data: "null" }]],
    ["cap.batch", [{ name: "lookup", data: "3" }]],
  ]);
});

test("readers validate commands and inputs locally, independent of the original array", async () => {
  const { api, requests } = page(() => ok([ok(1)]));
  for (const names of [[], null, ["bad name"]]) assert.throws(() => api.reader(names), { code: "invalid_argument" });
  assert.throws(() => api.reader(["cap.state.read"]), { code: "forbidden" });
  const allowed = ["count"], read = api.reader(allowed);
  allowed.push("write");
  await assert.rejects(read("write"), { code: "forbidden" });
  await assert.rejects(read("cap.batch"), { code: "forbidden" });
  await assert.rejects(read("count", 1n), { code: "invalid_argument" });
  assert.equal(requests.length, 0);
  assert.equal(await read("count"), 1);
});

test("every group gets host preflight and a failed group is never retried", async () => {
  const { api, requests } = page((_, calls) => calls.some(call => call.name === "private")
    ? failure("forbidden") : ok({items: calls.map(call => JSON.parse(call.data)), errors: []}));
  const read = api.reader(["read", "private"]);
  const results = await Promise.allSettled(Array.from({ length: 66 }, (_, i) => read(i === 63 ? "private" : "read", i)));
  assert.deepEqual(requests.map(([, calls]) => calls.length), [64, 2]);
  assert.ok(results.slice(0, 64).every(result => result.reason.code === "forbidden"));
  assert.deepEqual(results.slice(64).map(result => result.value), [64, 65]);
});

test("only identical scalar reads share a getter, mixed reads retain batch preflight", async () => {
  const calls = [];
  let value = false;
  const transport = { postMessage(request) {
    calls.push(request);
    return request === 0 ? value : JSON.stringify(failure("forbidden"));
  } };
  const context = { webkit: { messageHandlers: { capillary: transport } } };
  vm.runInNewContext(install, context)({ app: {}, window: "main", scalarReads: ["done"] });
  const read = context.capillary.reader(["done", "private"]);
  assert.deepEqual(await Promise.all([read("done"), read("done")]), [false, false]);
  value = JSON.stringify(failure("range"));
  const range = await Promise.allSettled([read("done"), read("done")]);
  assert.ok(range.every(result => result.reason.code === "range"));
  const denied = await Promise.allSettled([read("done"), read("private")]);
  assert.ok(denied.every(result => result.reason.code === "forbidden"));
  assert.deepEqual(calls, [0, 0, 'cap.values\n"done private"']);
});

test("per-command failures stay local and group errors settle every promise", async () => {
  const { api, requests } = page(() => ok({items:[0, failure("missing")], errors:[1]}));
  const read = api.reader(["read"]);
  const [first, second] = await Promise.allSettled([read("read"), read("read")]);
  assert.equal(first.value, 0);
  assert.ok(second.reason instanceof api.CapillaryError);
  assert.equal(second.reason.message, "Failed missing");
  const large = "🍋".repeat(132000);
  const rejected = await Promise.allSettled([read("read", large), read("read", large)]);
  assert.ok(rejected.every(item => item.reason.code === "too_large"));
  assert.equal(requests.length, 1);
  for (const [code, host] of [["protocol", () => ok([ok(1)])], ["transport", () => { throw Error("gone"); }]]) {
    const lookup = page(host).api.reader(["lookup"]);
    const results = await Promise.allSettled([lookup("lookup"), lookup("lookup")]);
    assert.ok(results.every(result => result.reason.code === code));
  }
});
