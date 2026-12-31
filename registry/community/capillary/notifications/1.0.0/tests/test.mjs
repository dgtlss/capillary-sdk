import assert from "node:assert/strict";
import { notifier } from "../renderer/index.js";

const calls = [];
const notify = notifier({
  app: { name: "Notes" },
  notifications: {
    async show(title, message) {
      calls.push([title, message]);
      if (calls.length === 1) throw new Error("Denied");
      return null;
    },
  },
});
assert.throws(() => notify(42), TypeError);
assert.throws(() => notify("ok", "   "), TypeError);
const first = notify("Saved");
assert.equal(notify("Saved", "Notes"), first);
const other = notify("Saved", "Backup");
assert.notEqual(first, other);
await assert.rejects(first, /Denied/);
assert.equal(await other, null);
await notify("Saved");
await notify("Saved");
assert.deepEqual(calls, [
  ["Notes", "Saved"], ["Backup", "Saved"], ["Notes", "Saved"], ["Notes", "Saved"],
]);
