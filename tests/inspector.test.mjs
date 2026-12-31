import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = name => readFileSync(new URL("../renderer/" + name + ".js", import.meta.url), "utf8");
const bridge = source("bridge");
const diagnostics = source("diagnostics");
const inspector = source("inspector");

class Element {
  constructor(tag) { this.tag = tag; this.style = {}; this.nodes = []; }
  setAttribute() {}
  append(node) { this.nodes.push(node); node.parent = this; }
  prepend(node) { this.nodes.unshift(node); node.parent = this; }
  attachShadow() { return this.shadow = new Element("shadow"); }
  remove() { this.parent.nodes.splice(this.parent.nodes.indexOf(this), 1); }
  replaceChildren() { this.nodes.length = 0; }
  get childElementCount() { return this.nodes.length; }
  get lastElementChild() { return this.nodes.at(-1); }
  get text() { return [this.textContent, ...this.nodes.map(child => child.text)].join(" "); }
  find(name) {
    if (this.tag === name || this.textContent === name) return this;
    for (const child of this.nodes) {
      const hit = child.find(name);
      if (hit) return hit;
    }
  }
}

function load(postMessage, commands = ["read"]) {
  const documentElement = new Element("html");
  const listeners = {};
  let time = 0;
  const context = {
    TextEncoder, console: { info() {} }, performance: { now: () => ++time },
    addEventListener(name, fn) { listeners[name] = fn; },
    document: { documentElement, createElement: tag => new Element(tag) },
    webkit: { messageHandlers: { capillary: { postMessage } } },
  };
  vm.runInNewContext(`((metadata, grants) => {
    ${diagnostics}
    (metadata);
    ${inspector}
    (metadata, grants, (globalThis, metadata) => {
      ${bridge}
      (metadata);
    });
  })`, context)(
    { token: "privatetoken", window: "main", app: { name: "Sample" } },
    [{ id: "main", permissions: ["Window"], commands },
     { id: "other", permissions: ["Storage"], commands: ["other.read"] }]);
  function toggle() {
    listeners.keydown({ ctrlKey: true, shiftKey: true, key: "I", preventDefault() {}, stopPropagation() {} });
    return documentElement.nodes[0]?.shadow;
  }
  return { context, toggle, documentElement, listeners };
}

test("recording is opt-in and leaves the API and native transport intact", async () => {
  const sent = [];
  const { context, toggle, documentElement } = load(async line => {
    sent.push(line);
    return '{"ok":true,"value":"sensitive"}';
  });
  assert.ok(Object.isFrozen(context.capillary));
  assert.equal(Object.getOwnPropertyDescriptor(context, "__capillaryDeliver").writable, false);
  await context.capillary.invoke("read");
  assert.equal(documentElement.childElementCount, 0);
  const panel = toggle();
  assert.match(panel.text, /Window/);
  assert.doesNotMatch(panel.text, /other.read|Storage|sensitive|IPC/);
  assert.equal(await context.capillary.invoke("read", "private"), "sensitive");
  assert.equal(sent[1], 'privatetoken\nread\n"private"');
  assert.match(panel.text, /IPC\s+read\s+ok\s+1.0/);
  let value;
  context.capillary.once("changed", data => { value = data; });
  context.__capillaryDeliver("changed", '"private"');
  assert.equal(value, "private");
  assert.match(panel.text, /Event\s+changed/);
  assert.doesNotMatch(panel.text, /private|sensitive/);
  const capture = panel.find("input");
  capture.checked = true;
  capture.onchange();
  await context.capillary.clipboard.readText();
  assert.doesNotMatch(panel.text, /sensitive/);
  await context.capillary.invoke("read");
  assert.match(panel.text, /sensitive/);
  panel.find("Clear").onclick();
  assert.doesNotMatch(panel.text, /sensitive|IPC|changed/);
  panel.find("Close").onclick();
  assert.equal(documentElement.childElementCount, 0);
});

test("failed calls and late replies retain bridge semantics with bounded history", async () => {
  let resolve;
  const { context, toggle } = load(async line => {
    if (line.includes("read")) return new Promise(done => { resolve = done; });
    if (line.includes("broken")) throw new Error("disconnected");
    return '{"ok":false,"error":{"code":"forbidden","message":"No."}}';
  });
  const panel = toggle();
  await assert.rejects(context.capillary.invoke("blocked"), { code: "forbidden" });
  await assert.rejects(context.capillary.invoke("broken"), { code: "transport" });
  assert.match(panel.text, /blocked\s+forbidden/);
  assert.match(panel.text, /broken\s+transport/);
  for (let i = 0; i < 110; i++) context.__capillaryDeliver("update", "0");
  assert.equal(panel.find("tbody").childElementCount, 100);
  const pending = context.capillary.invoke("read");
  toggle();
  const fresh = toggle();
  resolve('{"ok":true,"value":42}');
  assert.equal(await pending, 42);
  assert.equal(fresh.find("tbody").childElementCount, 0);
});

test("diagnostics remain separate from the inspector and stop formatting after the limit", () => {
  const sent = [];
  const { context, toggle } = load(async line => sent.push(line));
  const panel = toggle();
  let formatted = false;
  context.console.info("log\nline\u2028end", "x".repeat(5000), { toJSON() { formatted = true; } });
  assert.equal(formatted, false);
  assert.equal(sent[0], "privatetoken\n!console\ninfo " + "log line end ".padEnd(4000, "x"));
  assert.equal(panel.find("tbody").childElementCount, 0);
});

test("command runner validates the window grant and JSON, and never echoes payloads or errors", async () => {
  const sent = [];
  const { toggle } = load(async line => {
    sent.push(line);
    return sent.length === 1
      ? '{"ok":true,"value":"private result"}'
      : '{"ok":false,"error":{"code":"forbidden","message":"private error"}}';
  });
  const panel = toggle();
  const select = panel.find("select");
  const input = panel.find("textarea");
  const run = panel.find("Run");
  assert.deepEqual(select.nodes.map(option => option.value), ["read"]);
  input.value = "null";
  for (const name of ["other.read", "cap.clipboard.read", "read\nother"]) {
    select.value = name;
    await run.onclick();
  }
  select.value = "read";
  input.value = "{private";
  await run.onclick();
  assert.match(panel.text, /valid JSON/);
  assert.deepEqual(sent, []);
  input.value = ' { "key": "private input" } ';
  await run.onclick();
  assert.equal(input.value, "");
  assert.match(panel.text, /read succeeded/);
  assert.match(panel.text, /IPC\s+read\s+ok/);
  await run.onclick();
  assert.deepEqual(sent, ['privatetoken\nread\n{"key":"private input"}', 'privatetoken\nread\nnull']);
  assert.match(panel.text, /read failed/);
  assert.match(panel.text, /forbidden/);
  assert.doesNotMatch(panel.text, /private/);
});

test("Clear discards pending command results and input without dispatching twice", async () => {
  let resolve;
  let calls = 0;
  const { toggle } = load(() => new Promise(done => { calls++; resolve = done; }));
  const panel = toggle();
  panel.find("select").value = "read";
  const run = panel.find("Run");
  const payload = panel.find("textarea");
  const replies = panel.find("input");
  replies.checked = true;
  replies.onchange();
  payload.value = "";
  const running = run.onclick();
  assert.equal(run.disabled, true);
  await run.onclick();
  assert.equal(calls, 1);
  payload.value = '"in progress"';
  panel.find("Clear").onclick();
  assert.equal(payload.value, "");
  resolve('{"ok":true,"value":"private"}');
  await running;
  assert.equal(run.disabled, false);
  assert.doesNotMatch(panel.text, /Running|succeeded|private|IPC/);
});

test("a window without application commands cannot run or preview native requests", async () => {
  for (const commands of [[], ["cap.clipboard.read"]]) {
    const { toggle, context } = load(async () => '{"ok":true,"value":"private"}', commands);
    const panel = toggle();
    assert.equal(panel.find("Run"), undefined);
    const replies = panel.find("input");
    replies.checked = true;
    replies.onchange();
    assert.equal(await context.capillary.clipboard.readText(), "private");
    assert.doesNotMatch(panel.text, /private/);
  }
});

test("time travel restores isolated snapshots, branches on capture and hides values by default", async () => {
  const sent = [];
  const { context, toggle } = load(async line => sent.push(line));
  const { debug } = context.capillary;
  assert.ok(Object.isFrozen(debug));
  let state = { draft: ["private"] };
  let reads = 0;
  const stop = debug.track("editor", {
    snapshot() { reads++; return state; },
    restore(value) { state = value; },
  });
  assert.equal(debug.capture("editor"), false);
  const panel = toggle();
  assert.equal(reads, 0);
  assert.equal(debug.capture("unknown"), false);
  assert.equal(panel.find("Capture").onclick(), true);
  state.draft[0] = "second";
  assert.equal(debug.capture("editor"), true);
  assert.match(panel.text, /2 \/ 2/);
  assert.doesNotMatch(panel.text, /private|second/);
  const show = panel.find("Show state").parent.find("input");
  show.checked = true;
  show.onchange();
  assert.match(panel.text, /second/);
  await panel.find("Rewind").onclick();
  assert.equal(state.draft[0], "private");
  assert.equal(panel.find("Rewind").disabled, true);
  assert.match(panel.text, /private/);
  state.draft[0] = "mutation";
  await panel.find("Redo").onclick();
  assert.equal(state.draft[0], "second");
  await panel.find("Rewind").onclick();
  assert.equal(state.draft[0], "private");
  state.draft[0] = "branch";
  assert.equal(debug.capture("editor"), true);
  assert.equal(panel.find("Redo").disabled, true);
  assert.match(panel.text, /branch/);
  show.checked = false;
  show.onchange();
  assert.doesNotMatch(panel.text, /branch/);
  stop();
  assert.equal(panel.find("Rewind"), undefined);
  assert.equal(debug.capture("editor"), false);
  debug.track("editor", { snapshot: () => 1, restore() {} });
  stop();
  assert.equal(debug.capture("editor"), true);
  assert.match(panel.text, /1 \/ 1/);
  assert.deepEqual(sent, []);
});

test("time travel bounds tracks, UTF-8 bytes and history, preserving redo on invalid captures", async () => {
  const sent = [];
  const { context, toggle } = load(async line => sent.push(line));
  const { debug } = context.capillary;
  const panel = toggle();
  let state;
  const hooks = { snapshot: () => state, restore(value) { state = value; } };
  assert.throws(() => debug.track("bad\ntrack", hooks), /name/);
  assert.throws(() => debug.track("bad", {}), /restore/);
  debug.track("count", hooks);
  assert.throws(() => debug.track("count", hooks), /registered/);
  for (let i = 0; i < 55; i++) {
    state = i;
    assert.equal(debug.capture("count"), true);
  }
  assert.match(panel.text, /50 \/ 50/);
  const rewind = panel.find("Rewind");
  for (let i = 0; i < 49; i++) await rewind.onclick();
  assert.equal(state, 5);
  assert.equal(rewind.disabled, true);
  const cycle = {};
  cycle.self = cycle;
  for (state of [cycle, 3n, { a: undefined }, NaN, new Map(), "💡".repeat(4096)]) {
    assert.equal(debug.capture("count"), false);
  }
  assert.match(panel.text, /Capture failed/);
  await panel.find("Redo").onclick();
  assert.equal(state, 6);
  assert.doesNotMatch(panel.text, /Capture failed/);
  state = "x".repeat(16382);
  assert.equal(debug.capture("count"), true);
  const show = panel.find("Show state").parent.find("input");
  show.checked = true;
  show.onchange();
  assert.equal(panel.find("Time travel · count").parent.find("pre").textContent.length, 4096);
  await rewind.onclick();
  await panel.find("Redo").onclick();
  assert.equal(state.length, 16382);
  for (let i = 1; i < 16; i++) debug.track("count" + i, hooks);
  assert.throws(() => debug.track("overflow", hooks), /16/);
  assert.deepEqual(sent, []);
});

test("failed and pending restores do not move the cursor or repopulate cleared history", async () => {
  const sent = [];
  const { context, toggle } = load(async line => sent.push(line));
  const { debug } = context.capillary;
  let finish;
  let fail = true;
  let nested;
  let state = 0;
  debug.track("model", {
    snapshot() {
      if (state === -1) throw new Error("private snapshot failure");
      return state;
    },
    async restore(value) {
      nested = debug.capture("model");
      if (fail) throw new Error("private restore failure");
      await new Promise(resolve => { finish = resolve; });
      state = value;
    },
  });
  const panel = toggle();
  debug.capture("model");
  state = 1;
  debug.capture("model");
  state = -1;
  assert.equal(debug.capture("model"), false);
  await panel.find("Rewind").onclick();
  assert.equal(nested, false);
  assert.match(panel.text, /Restore failed/);
  assert.match(panel.text, /2 \/ 2/);
  assert.doesNotMatch(panel.text, /private/);
  fail = false;
  const pending = panel.find("Rewind").onclick();
  assert.equal(panel.find("Capture").disabled, true);
  assert.equal(debug.capture("model"), false);
  panel.find("Clear").onclick();
  finish();
  await pending;
  assert.equal(state, 0);
  assert.match(panel.text, /0 \/ 0/);
  assert.equal(debug.capture("model"), true);
  assert.match(panel.text, /1 \/ 1/);
  toggle();
  assert.equal(debug.capture("model"), false);
  assert.match(toggle().text, /0 \/ 0/);
  assert.deepEqual(sent, []);
});

test("plain release and smoke bridges have no debug API or inspector shortcut", () => {
  for (const mode of ["release", "smoke"]) {
    const events = [];
    const context = { TextEncoder, console: {}, addEventListener(name) { events.push(name); } };
    const metadata = { app: {}, window: "main", transport: { postMessage() {} } };
    if (mode === "smoke") vm.runInNewContext(diagnostics, context)(metadata);
    vm.runInNewContext(bridge, context)(metadata);
    assert.equal("debug" in context.capillary, false);
    assert.equal(events.includes("keydown"), false);
  }
});
