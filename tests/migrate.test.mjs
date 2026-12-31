import test from "node:test";
import assert from "node:assert/strict";

const groups = new Map();
const calls = [];
globalThis.capillary = {
  app: { name: "Test", version: "1.0.0" },
  on(name, fn) {
    if (!groups.has(name)) groups.set(name, new Set());
    const group = groups.get(name);
    group.add(fn);
    return () => group.delete(fn);
  },
  invoke: (...args) => calls.push(args),
  clipboard: {
    readText: async () => null,
    writeText: async () => { throw Object.assign(new Error("Denied"), { code: "forbidden" }); },
  },
  dialog: {
    message: async (...args) => calls.push(args),
    confirm: async (...args) => { calls.push(args); return false; },
  },
};
const { ipcRenderer, clipboard, dialog, app } = await import("../tools/electron-compat.mjs");

test("compatibility module forwards only supported requests", async () => {
  assert.equal(app.getName(), "Test");
  assert.equal(app.getVersion(), "1.0.0");
  await ipcRenderer.invoke("read", { value: 1 });
  assert.deepEqual(calls.pop(), ["read", { value: 1 }]);
  await assert.rejects(ipcRenderer.invoke("cap.clipboard.read"), TypeError);
  await assert.rejects(ipcRenderer.invoke("many", 1, 2), TypeError);
  assert.equal(calls.length, 0);
  assert.equal(await clipboard.readText(), "");
  await assert.rejects(clipboard.writeText("private"), { code: "forbidden" });
  await assert.rejects(clipboard.readText("selection"), TypeError);
  assert.equal((await dialog.showMessageBox({ message: "OK?" })).response, 0);
  assert.deepEqual(calls.pop(), ["Test", "OK?"]);
  const answer = await dialog.showMessageBox({ message: "Delete?", buttons: ["Delete", "Cancel"] });
  assert.deepEqual(answer, { response: 1, checkboxChecked: false });
  assert.deepEqual(calls.pop(), ["Test", "Delete?", "Delete"]);
  await assert.rejects(dialog.showMessageBox({ message: "Proceed?", buttons: ["Cancel", "Yes"] }), TypeError);
  await assert.rejects(dialog.showMessageBox({ message: "OK?", detail: "important" }), TypeError);
  assert.equal(calls.length, 0);
});

test("events preserve listener order, duplicates, once and explicit removal", () => {
  const seen = [];
  function listen(event, value) {
    assert.deepEqual(event, {});
    assert.equal(this, ipcRenderer);
    seen.push(value);
  }
  const emit = value => [...groups.get("changed")].forEach(fn => fn(value));
  ipcRenderer.on("changed", listen).once("changed", listen).on("changed", listen);
  ipcRenderer.removeListener("changed", listen);
  emit(1);
  emit(2);
  ipcRenderer.off("changed", listen);
  emit(3);
  assert.deepEqual(seen, [1, 1, 2]);
  ipcRenderer.on("other", listen).on("changed", listen).removeAllListeners("changed");
  assert.equal(groups.get("changed").size, 0);
  assert.equal(groups.get("other").size, 1);
  ipcRenderer.removeAllListeners();
  assert.equal(groups.get("other").size, 0);
});
