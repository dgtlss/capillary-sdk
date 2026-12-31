import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const install = readFileSync(new URL("../renderer/bridge.js", import.meta.url), "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));
const entry = (version, value) => ({ key: "board", version, json: JSON.stringify(value) });
const patch = (base, value) => ({ key: "board", version: base + 1, base, patch: JSON.stringify(value) });

function page() {
  const calls = [], events = new EventTarget();
  const context = {
    TextEncoder,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const transport = {
    postMessage(line) {
      const [name, json] = line.split("\n");
      return new Promise(resolve => calls.push({
        name, payload: JSON.parse(json),
        ok: value => resolve(JSON.stringify({ ok: true, value })),
        reject: code => resolve(JSON.stringify({ ok: false, error: { code, message: code } })),
      }));
    },
  };
  vm.runInNewContext(install, context)({ app: {}, window: "main", transport });
  return {
    api: context.capillary, calls,
    send: data => context.__capillaryDeliver("cap.state.board", JSON.stringify(data)),
    hide: () => events.dispatchEvent(new Event("pagehide")),
  };
}

test("one read per key feeds signals, live snapshots and independent mutable callbacks", async () => {
  const { api, calls, send, hide } = page();
  const a = api.signal("board"), b = api.signal("board"), live = api.state("board").live();
  const seen = [];
  const stop = api.state("board").subscribe(item => { item.fixed[0] = 0; seen.push(item.count); });
  a.subscribe(() => assert.fail("disposed"));
  a.dispose();
  await assert.rejects(a.ready, { code: "cancelled" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "cap.state.read");
  calls[0].ok(entry(1, { fixed: [42], count: 1 }));
  await Promise.all([b.ready, live.ready]);
  const fixed = b.value.fixed;
  assert.equal(fixed[0], 42);
  assert.equal(live.current, b.value);
  const values = [];
  b.subscribe(item => values.push(item.count));
  send(patch(1, { count: 2, child: [1] }));
  send(patch(1, { count: 9 }));
  assert.equal(b.value.fixed, fixed);
  assert.throws(() => b.value.child.push(2));
  assert.equal(b.version, 2);
  assert.deepEqual(seen, [1, 2]);
  assert.deepEqual(values, [1, 2]);
  stop();
  for (let i = 0; i < 10000; i++) assert.equal(b.value.count, 2);
  assert.equal(calls.length, 1);
  hide();
  assert.equal(b.value, undefined);
  assert.equal(live.current, undefined);
  const fresh = api.signal("board");
  calls[1].ok(null);
  await fresh.ready;
  assert.equal(fresh.value, undefined);
  send(entry(3, null));
  assert.equal(fresh.value, null);
});

test("gaps coalesce into one snapshot read, even before startup or across a newer event", async () => {
  const { api, calls, send } = page();
  const handle = api.signal("board");
  send(patch(2, { n: 3 }));
  send(patch(3, { n: 4 }));
  calls[0].ok(entry(1, { n: 1 }));
  await tick();
  assert.equal(calls.length, 2);
  calls[1].ok(entry(4, { n: 4, title: "Hello" }));
  await handle.ready;
  assert.equal(handle.value.n, 4);
  send(patch(6, { n: 7 }));
  send(patch(7, { n: 8 }));
  assert.equal(handle.version, 4);
  assert.equal(calls.length, 3);
  send(entry(9, { n: 9, title: "Final" }));
  calls[2].ok(entry(7, { n: 7 }));
  await tick();
  assert.equal(handle.value.title, "Final");
  assert.equal(handle.version, 9);
  assert.equal(calls.length, 3);
});

test("rejected edits replay overlapping commands in order, including already resolved replies", async () => {
  const { api, calls } = page();
  const writer = api.signal("board", { increment: x => x + 1, add: (x, payload) => x + payload.n });
  const reader = api.signal("board"), live = api.state("board").live();
  calls[0].ok(entry(2, 0));
  await writer.ready;
  const values = [];
  reader.subscribe(n => values.push(n));
  const first = writer.increment(), payload = { n: 2 }, next = writer.add(payload);
  payload.n = 20;
  assert.equal(writer.value, 3);
  assert.equal(live.current, 0);
  assert.equal(calls[1].name, "increment");
  assert.deepEqual(calls[2].payload, { n: 2 });
  calls[2].ok("saved");
  assert.equal(await next, "saved");
  calls[1].reject("forbidden");
  await assert.rejects(first, { code: "forbidden" });
  assert.deepEqual(values, [0, 1, 3, 2]);
  const p = writer.increment(), q = writer.increment();
  calls[3].reject("invalid_argument");
  await assert.rejects(p);
  assert.equal(writer.value, 3);
  calls[4].reject("forbidden");
  await assert.rejects(q);
  assert.equal(writer.value, 2);
});

test("patches always use confirmed data and late failures never erase another window's changes", async () => {
  const { api, calls, send } = page();
  const board = api.signal("board", { increment: x => ({ ...x, count: x.count + 1 }) });
  calls[0].ok(entry(1, { count: 0, title: "One" }));
  await board.ready;
  const a = board.increment(), b = board.increment();
  assert.equal(board.value.count, 2);
  send(patch(1, { count: 1 }));
  assert.equal(board.value.count, 2);
  send(patch(2, { title: "Two" }));
  assert.equal(board.value.count, 1);
  calls[1].ok(null);
  calls[2].reject("forbidden");
  await a;
  await assert.rejects(b);
  assert.equal(board.value.title, "Two");
  assert.equal(board.version, 3);
  assert.equal(board.value.count, 1);
});

test("invalid bindings cannot bypass command checks and denied reads never start writes", async () => {
  const { api, calls } = page();
  assert.throws(() => api.signal("board", { "cap.store.get": null }), { code: "forbidden" });
  assert.throws(() => api.signal("board", { dispose: null }));
  assert.throws(() => api.signal("board", { then: null }));
  assert.equal(calls.length, 0);
  const board = api.signal("board", { save: null });
  const result = board.save("edit");
  calls[0].reject("forbidden");
  await assert.rejects(board.ready, { code: "forbidden" });
  await assert.rejects(result, { code: "forbidden" });
  assert.equal(calls.length, 1);
  await assert.rejects(board.save("again"));
});

test("command-only bindings wait for authorization and capture arguments before starting", async () => {
  const { api, calls, send } = page();
  const handle = api.signal("board", { save: null });
  const input = { n: 2 };
  const result = handle.save(input);
  input.n = 3;
  assert.equal(calls.length, 1);
  calls[0].ok(entry(1, 1));
  await tick();
  assert.equal(handle.value, 1);
  assert.deepEqual(calls[1].payload, { n: 2 });
  send(entry(2, 2));
  calls[1].ok(true);
  assert.equal(await result, true);
  assert.equal(handle.value, 2);
  handle.dispose();
  await assert.rejects(handle.save({}), { code: "cancelled" });
  assert.equal(calls.length, 2);
});
