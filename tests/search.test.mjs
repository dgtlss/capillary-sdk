import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

function renderer(invoke) {
  const metadata = {};
  const context = {setTimeout, TextEncoder, DOMException};
  const source = readFileSync(new URL("../renderer/search.js", import.meta.url), "utf8");
  runInNewContext(source, context)(metadata);
  context.capillary = {invoke};
  return metadata.search;
}

test("binds only the requested commands through the installed bridge", async () => {
  const calls = [];
  const search = renderer(async (...args) => calls.push(structuredClone(args)));
  for (const name of [null, "cap", "cap.window", ".query", "a".repeat(58), "a\nb"])
    assert.throws(() => search(name), /Invalid search index/);
  const index = search("notes-2");
  assert(Object.isFrozen(index));
  const docs = [{id: "a", text: "sea"}];
  await index.index(docs);
  await index.query("sea");
  await index.query("sea", {fuzzy: true, limit: 3});
  await index.remove("a");
  assert.deepEqual(calls, [
    ["notes-2.index", docs], ["notes-2.query", {text: "sea", limit: 20, fuzzy: false}],
    ["notes-2.query", {text: "sea", limit: 3, fuzzy: true}], ["notes-2.remove", "a"]
  ]);
});

test("incremental updates bound UTF-8 payloads and await each batch", async () => {
  const sizes = [];
  let total = 0, busy = false;
  const index = renderer(async (name, batch) => {
    assert.equal(name, "notes.index");
    assert(!busy);
    busy = true;
    assert(Buffer.byteLength(JSON.stringify(batch)) <= 1048576);
    sizes.push(batch.length);
    await new Promise(resolve => setTimeout(resolve, 1));
    busy = false;
    return total += batch.length;
  })("notes");
  async function* stream() {
    for (let id = 0; id < 9; id++) yield {id: String(id), text: "é".repeat(131072)};
  }
  assert.equal(await index.update(stream()), 9);
  assert.equal(await index.update([]), 9);
  assert.deepEqual(sizes, [3, 3, 3, 0]);
  await assert.rejects(index.update([], {batchSize: 0}), /batch size/);
});

test("cancellation stops after the active batch, and command denials propagate", async () => {
  const controller = new AbortController();
  let count = 0;
  const index = renderer(async (name, batch) => {
    count += batch.length;
    controller.abort();
    return count;
  })("docs");
  const docs = [{id: "a", text: "a"}, {id: "b", text: "b"}];
  await assert.rejects(index.update(docs, {batchSize: 1, signal: controller.signal}), {name: "AbortError"});
  await assert.rejects(index.update(docs, {signal: controller.signal}), {name: "AbortError"});
  assert.equal(count, 1);
  const denied = renderer(async () => { throw new Error("forbidden"); })("docs");
  await assert.rejects(denied.query("x"), /forbidden/);
  await assert.rejects(denied.update(docs), /forbidden/);
});
