import assert from "node:assert/strict";
import { onTray } from "../renderer/index.js";

let receive;
const desktop = {
  on(event, handler) {
    assert.equal(event, "tray");
    receive = handler;
    return () => { receive = undefined; };
  },
};
assert.throws(() => onTray({ "bad id": () => {} }, desktop), TypeError);
assert.throws(() => onTray({ reset: 1 }, desktop), TypeError);
assert.equal(receive, undefined);
const calls = [];
const actions = { "notes.new": () => calls.push("new"), reset: () => calls.push("reset") };
const stop = onTray(actions, desktop);
delete actions.reset;
for (const id of ["unknown", "toString", "notes.new", "reset"]) receive(id);
stop();
receive?.("reset");
assert.deepEqual(calls, ["new", "reset"]);
