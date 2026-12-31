import assert from "node:assert/strict";
import { clipboard } from "../renderer/index.js";

let text = null;
const board = clipboard({ clipboard: {
  async readText() { return text; },
  async writeText(value) { text = value; },
} });
assert.equal(await board.pasteLines(), undefined);
assert.equal(await board.pasteJSON(), undefined);
await board.copyLines(["red", "", "blå"]);
assert.equal(text, "red\n\nblå");
text = "a\r\nb\rc\n";
assert.deepEqual(await board.pasteLines(), ["a", "b", "c", ""]);
for (const lines of [[], [5], ["a\nb"], ["a\0"], Array(1)]) {
  await assert.rejects(board.copyLines(lines), TypeError);
}
await assert.rejects(board.copyJSON(undefined), TypeError);
assert.equal(text, "a\r\nb\rc\n");
await assert.rejects(board.pasteJSON(), { name: "SyntaxError", message: "Clipboard text is not valid JSON" });
await board.copyJSON(null);
assert.equal(await board.pasteJSON(), null);
await board.copyJSON({ who: "José", ids: [2, 3] });
assert.deepEqual(await board.pasteJSON(), { who: "José", ids: [2, 3] });
