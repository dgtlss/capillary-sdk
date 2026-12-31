import assert from "node:assert/strict";
import { createPermissions } from "../renderer/index.js";

const base = { id: "history", label: "Search history", purpose: "Remember recent searches.", read: () => "blocked" };
for (const invalid of [[], [base, base], ...[
    { id: "" }, { id: "a b" }, { label: " " }, { purpose: "" }, { read: true }, { set: false }
].map(fields => [{ ...base, ...fields }])]) {
    assert.throws(() => createPermissions(invalid), TypeError);
}

let value = "blocked";
const calls = [];
const definition = {
    ...base,
    read() { calls.push("read"); return value; },
    set(allowed) { calls.push(allowed); value = allowed ? "allowed" : "blocked"; }
};
const permissions = createPermissions([
    definition, { ...base, id: "read-only", read: () => "allowed" },
    { ...definition, id: "offline", read: () => "unavailable" },
    { ...definition, id: "unknown", read: () => "unknown" },
    { ...definition, id: "invalid", read: () => true },
    { ...definition, id: "broken", read: () => { throw Error("private"); } }
]);
definition.set = () => { throw Error("replaced"); };
assert.deepEqual(calls, []);
assert.equal(permissions.snapshot()[0].editable, false);
await assert.rejects(permissions.set("history", true));
const states = await permissions.refresh();
assert.deepEqual(states.map(s => s.status), ["blocked", "allowed", "unavailable", "unknown", "unknown", "unknown"]);
assert.deepEqual(states.map(s => s.editable), [true, false, false, false, false, false]);
assert.deepEqual(states.slice(-2).map(s => s.error), ["check-failed", "check-failed"]);
assert.ok(!JSON.stringify(states).includes("private"));
states[0].status = "allowed";
assert.equal(permissions.snapshot()[0].status, "blocked");
for (const id of ["missing", "read-only", "offline", "unknown", "invalid", "broken"]) {
    await assert.rejects(permissions.set(id, true));
}
await assert.rejects(permissions.set("history", 1), TypeError);
await permissions.set("history", false);
assert.deepEqual(calls, ["read"]);
assert.equal((await permissions.set("history", true)).status, "allowed");
assert.equal((await permissions.set("history", false)).status, "blocked");
assert.deepEqual(calls, ["read", true, "read", false, "read"]);

const failure = createPermissions([
    { ...base, set() {} },
    { ...base, id: "partial", read: () => value, set() { value = "allowed"; throw Error("private"); } }
]);
await failure.refresh();
assert.equal((await failure.set("history", true)).error, "change-failed");
const result = await failure.set("partial", true);
assert.equal(result.error, "change-failed");
assert.equal(result.status, "allowed");
assert.equal((await failure.refresh())[1].error, null);

// Minimal DOM surface used by the panel. Reject accidental HTML insertion.
class Element {
    constructor(tag) { this.tag = tag; }
    ownerDocument = { createElement: tag => new Element(tag) };
    children = [];
    attrs = new Map();
    appendChild(child) { child.parent = this; this.children.push(child); }
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
    setAttribute(key, value) { this.attrs.set(key, value); }
    addEventListener(type, handler) { this[type] = handler; }
    all() { return [this, ...this.children.flatMap(child => child.all())]; }
}
const host = new Element("div");
const label = "<img src=x>";
let writes = 0, reads = 0, finish;
value = "blocked";
const ui = createPermissions([{
    ...base, label, read() { reads++; return value; },
    set(allowed) {
        writes++;
        return new Promise(resolve => { finish = () => { value = allowed ? "allowed" : "blocked"; resolve(); }; });
    }
}, { ...base, id: "fixed" }]);
const tick = () => new Promise(resolve => setImmediate(resolve));
const unmount = ui.mount(host);
assert.throws(() => ui.mount(host));
assert.equal(ui.snapshot()[0].pending, "checking");
await tick();
const nodes = host.all();
const buttons = nodes.filter(node => node.tag === "button");
assert.equal(buttons.length, 2);
const [refresh, action] = buttons;
assert.equal(action.type, "button");
assert.equal(action.attrs.get("aria-label"), "Allow " + label);
assert.equal(nodes.find(node => node.tag === "h3").textContent, label);
assert.equal(nodes.filter(node => node.attrs.get("role") === "status").length, 2);
assert.equal(writes, 0);
action.click();
action.click();
refresh.click();
assert.equal(action.attrs.get("aria-disabled"), "true");
assert.equal(ui.snapshot()[0].pending, "changing");
await assert.rejects(ui.set("history", true));
await ui.refresh();
assert.equal(reads, 1);
assert.equal(writes, 1);
finish();
await tick();
assert.equal(action.textContent, "Block");
assert.equal(reads, 2);
refresh.click();
await tick();
assert.equal(reads, 3);
action.click();
unmount();
assert.equal(host.children.length, 0);
finish();
await tick();
assert.equal(ui.snapshot()[0].status, "blocked");
const again = ui.mount(host);
unmount();
action.click();
await tick();
assert.equal(writes, 2);
assert.equal(host.children.length, 1);
again();
