import assert from "node:assert/strict";
import { onShortcut, shortcutLabel } from "../renderer/index.js";

const handlers = new Set();
const desktop = {
  on(event, handler) {
    assert.equal(event, "shortcut");
    handlers.add(handler);
    return () => handlers.delete(handler);
  },
};
function send(id) {
  for (const handler of handlers) handler(id);
}
assert.throws(() => onShortcut("bad id", () => {}, desktop), TypeError);
assert.throws(() => onShortcut("valid", false, desktop), TypeError);
const calls = [];
const stop = onShortcut("search", () => calls.push("search"), desktop);
const stopOther = onShortcut("new.note", () => calls.push("new"), desktop);
send("unknown");
send("search");
stop();
send("search");
send("new.note");
stopOther();
assert.deepEqual(calls, ["search", "new"]);
assert.equal(handlers.size, 0);

const chord = { key: "n", shift: true, menu: "new.note", background: true };
assert.equal(shortcutLabel(chord, "macos"), "⌥⇧⌘N");
assert.equal(shortcutLabel(chord, "windows"), "Ctrl+Alt+Shift+N");
assert.equal(shortcutLabel({ key: "k" }, "windows"), "Ctrl+Alt+K");
assert.throws(() => shortcutLabel(chord, "linux"), RangeError);
assert.throws(() => shortcutLabel({ key: "F1" }, "macos"), TypeError);
assert.throws(() => shortcutLabel({ key: "s", shift: 1 }, "windows"), TypeError);
