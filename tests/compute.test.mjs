import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = name => readFileSync(new URL("../renderer/" + name, import.meta.url), "utf8");
const bridge = read("bridge.js");
function install(post, enabled = true) {
  const code = enabled ? bridge.replace("/* CAP_COMPUTE */", read("compute.js")) : bridge;
  const context = { setTimeout, clearTimeout, TextEncoder };
  vm.runInNewContext(code, context)({
    window: "main", app: {}, transport: { postMessage: async line => {
      const [name, json] = line.split("\n");
      return JSON.stringify({ ok: true, value: await post(name, JSON.parse(json)) });
    } },
  });
  return context.capillary;
}

test("compute is absent unless explicitly enabled", () => {
  assert.equal(install(null, false).compute, undefined);
});

test("jobs send ordinary JSON, coalesce progress and resolve nested results", async () => {
  const updates = [], calls = [], replies = [5, 5, 70, {ok:true, value: [3]}];
  const api = install((name, payload) => {
    calls.push([name, payload]);
    return calls.length === 1 ? 42 : replies.shift();
  });
  const task = api.compute("images.sort", [1, 2], {priority:"high", onProgress:n => updates.push(n)});
  assert.deepEqual(Array.from(await task), [3]);
  task.cancel();
  assert.deepEqual(updates, [5, 70, 100]);
  assert.deepEqual(calls, [["cap.compute.2.images.sort", [1, 2]], ...Array(4).fill(["cap.compute.poll", 42])]);
});

test("cancel before submission reply, during progress and via AbortSignal", async () => {
  for (const stage of ["early", "progress", "abort"]) {
    const calls = [];
    const controller = new AbortController();
    const api = install((name, value) => {
      calls.push([name, value]);
      return 13;
    });
    const task = api.compute("run", 2, {
      signal:controller.signal,
      onProgress() {
        if (stage === "abort") controller.abort();
        else task.cancel();
      },
    });
    if (stage === "early") task.cancel();
    await assert.rejects(task, { code:"cancelled" });
    task.cancel();
    assert.deepEqual(calls.at(-1), ["cap.compute.cancel", 13]);
    assert.equal(calls.length, stage === "early" ? 2 : 3);
  }
});

test("invalid requests and pre-aborted tasks do not enter the host", async () => {
  let calls = 0;
  const api = install(() => ++calls);
  for (const name of ["cap.poll", "a".repeat(51), "oops\n"]) {
    await assert.rejects(api.compute(name), {code:"invalid_argument"});
  }
  await assert.rejects(api.compute("run", null, {priority:"urgent"}), {code:"invalid_argument"});
  await assert.rejects(api.compute("run", null, {signal:AbortSignal.abort()}), {code:"cancelled"});
  assert.equal(calls, 0);
});

test("app errors and exceptions in progress callbacks reject with cleanup", async () => {
  const api = install(name => name.endsWith(".poll") ? {ok:false, error:{code:"bad_job", message:"No."}} : 7);
  await assert.rejects(api.compute("run"), {code:"bad_job", message:"No."});
  const calls = [];
  const broken = install(name => { calls.push(name); return 7; });
  await assert.rejects(broken.compute("run", null, {onProgress() { throw Error("oops"); }}), /oops/);
  assert.equal(calls.at(-1), "cap.compute.cancel");
});
