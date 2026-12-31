import assert from "node:assert/strict";
import { watchText } from "../renderer/index.js";

const path = "drafts/one.txt";
const options = { interval: 500, onError: assert.fail };
let poll;
let reads = 0;
let stopped = 0;
let text = "hello";
const desktop = { fs: {
  async watch(file, handler, config) {
    assert.equal(file, path);
    assert.equal(config, options);
    poll = handler;
    return () => { stopped++; };
  },
  async read(file) {
    assert.equal(file, path);
    reads++;
    return text;
  },
} };
await assert.rejects(watchText("", () => {}, options, desktop), TypeError);
await assert.rejects(watchText(path, null, options, desktop), TypeError);
const events = [];
const stop = await watchText(path, event => events.push(event), options, desktop);
assert.equal(events.length, 0);
await poll(123);
text = "";
await poll(234);
await poll(null);
assert.equal(reads, 2);
text = null;
await poll(345);
assert.deepEqual(events, [
  { path, modified: 123, text: "hello" },
  { path, modified: 234, text: "" },
  { path, modified: null, text: null },
  { path, modified: 345, text: null },
]);

let finish;
text = new Promise(resolve => { finish = resolve; });
const pending = poll(456);
stop();
stop();
finish("late");
await pending;
await poll(null);
assert.equal(events.length, 4);
assert.equal(stopped, 1);
