import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = name => readFileSync(new URL("../renderer/" + name, import.meta.url), "utf8");
const base = read("bridge.js").replace("/* CAP_COMPUTE */", read("compute.js"));

function install(options = {}, hook) {
  const limits = {workers: 8, maxThreads: 8, timeoutMs: 2000, maxInputBytes: 1048576,
                  maxWork: 10000000, maxMemoryBytes: 67108864, ...options};
  const source = base.replace("/* CAP_TASKS */", read("tasks.js")
    .replace("/* TASK_LIMITS */", JSON.stringify(limits)));
  const context = { setTimeout, clearTimeout, TextEncoder, AbortController };
  const calls = [], jobs = new Map();
  let sequence = 0, peak = 0;
  const transport = { async postMessage(line) {
    const [name, json] = line.split("\n");
    const value = JSON.parse(json);
    calls.push([name, value]);
    const override = await hook?.(name, value, calls);
    let result;
    if (override !== undefined) result = override;
    else if (name === "cap.compute.poll") {
      const [job, input] = jobs.get(value);
      jobs.delete(value);
      if (job === "indexFiles") result = {ok: true, value};
      if (job === "search") result = {ok: true, value: [{ id: input[0], score: (input[0] % 2) + 1 }]};
      if (job === "sumBytes") result = {ok: true, value: 27};
    } else if (/^cap\.compute\.[012]\./.test(name)) {
      jobs.set(++sequence, [name.split(".").at(-1), value]);
      peak = Math.max(peak, jobs.size);
      result = sequence;
    } else result = 0;
    return JSON.stringify({ok: true, value: result});
  }};
  vm.runInNewContext(source, context)({window: "main", app: {}, transport});
  return { api: context.capillary, calls, peak: () => peak };
}

const files = count => Array.from({length: count}, (_, n) => ({ name: "note" + n, text: async () => "hello" }));

test("opt in, partition files, merge top hits in input order and close once", async () => {
  const context = {};
  vm.runInNewContext(base, context)({app: {}, transport: {}});
  assert.equal(context.capillary.tasks, undefined);
  const {api, calls, peak} = install({maxThreads: 3});
  const progress = [];
  const task = api.tasks.run("indexFiles", {directory: files(21), concurrency: 8},
    {priority: "high", onProgress: value => progress.push(value)});
  const index = await task;
  task.cancel();
  assert.equal(index.count, 21);
  assert.equal(peak(), 3);
  assert.equal(calls.filter(([name]) => name === "cap.compute.2.indexFiles").length, 3);
  assert.deepEqual(progress, [0, 33, 66, 99, 100]);
  const hits = await index.search("hello", {limit: 2});
  assert.deepEqual(Array.from(hits, hit => hit.id), [1, 3]);
  await index.close();
  await index.close();
  assert.equal(calls.filter(([name]) => name === "cap.compute.close").length, 3);
  await assert.rejects(index.search("hello"), {code:"unknown_index"});
});

test("existing filesystem service reads app paths and named buffers send only a name", async () => {
  const {api, calls} = install({}, (name, data) => {
    if (name === "cap.fs.list") return ["a", "b"];
    if (name === "cap.fs.read") return data.path;
  });
  const index = await api.tasks.run("indexFiles", {directory: "notes", concurrency: 1});
  assert.deepEqual(calls.slice(0, 3), [
    ["cap.fs.list", {path:"notes"}], ["cap.fs.read", {path:"notes/a"}], ["cap.fs.read", {path:"notes/b"}],
  ]);
  await index.close();
  assert.equal(await api.tasks.run("sumBytes", {buffer:"data", priority:"low"}), 27);
  assert.deepEqual(calls.at(-2), ["cap.compute.0.sumBytes", "data"]);
});

test("cancel and deadline interrupt pending reads without submitting late results", async () => {
  for (const mode of ["cancel", "abort", "timeout"]) {
    const {api, calls} = install({timeoutMs: 20});
    const controller = new AbortController();
    const directory = [{name: "slow", text: () => new Promise(() => {})}];
    const task = api.tasks.run("indexFiles", {directory, signal:controller.signal});
    await Promise.resolve();
    if (mode === "cancel") { task.cancel(); task.cancel(); }
    if (mode === "abort") controller.abort();
    await assert.rejects(task, {code: mode === "timeout" ? "timeout" : "cancelled"});
    assert.equal(calls.length, 0);
  }
});

test("partial results are closed on failure or callback exceptions", async () => {
  const {api, calls} = install({}, (name, id) =>
    name === "cap.compute.poll" && id === 2 ? {ok:false, error:{code:"work_limit"}} : undefined);
  await assert.rejects(api.tasks.run("indexFiles", {directory:files(2)}), {code:"work_limit"});
  assert.ok(calls.some(([name,id]) => name === "cap.compute.close" && id === 1));
  const second = install();
  await assert.rejects(second.api.tasks.run("indexFiles", {
    directory: files(1), onProgress(n) { if (n === 100) throw Error("callback"); },
  }), /callback/);
  assert.deepEqual(second.calls.at(-1), ["cap.compute.close", 1]);
});

test("validate sources and combined budgets, even when each partition would fit", async () => {
  const {api, calls} = install();
  for (const args of [{}, {directory:files(1), concurrency:0}, {directory:[...files(1), ...files(1)]},
                      {directory:files(1), signal: AbortSignal.abort()}, {directory:files(1), priority:"now"}])
    await assert.rejects(api.tasks.run("indexFiles", args));
  assert.equal(calls.length, 0);
  for (const [key, n, code] of [["maxInputBytes", 4, "too_large"], ["maxWork", 60, "work_limit"],
                               ["maxMemoryBytes", 7500, "memory_limit"]]) {
    const {api} = install({[key]: n});
    await assert.rejects(api.tasks.run("indexFiles", {directory:files(2)}), {code});
  }
});

test("cancel from the first progress event before opening any file", async () => {
  const {api, calls} = install();
  let opened = false;
  const task = api.tasks.run("indexFiles", {
    directory: [{name:"first", text: async () => { opened = true; return ""; }}],
    onProgress() { task.cancel(); },
  });
  await assert.rejects(task, {code:"cancelled"});
  assert.equal(opened, false);
  assert.equal(calls.length, 0);
});

test("large indexes close in bounded batches and can retry a failed transport", async () => {
  let active = 0, peak = 0, fail = true;
  const {api} = install({workers: 4, maxInputBytes: 64}, async name => {
    if (name !== "cap.compute.close") return;
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (fail) { fail = false; throw Error("offline"); }
  });
  const index = await api.tasks.run("indexFiles", {directory: files(80)});
  await assert.rejects(index.close(), {code:"transport"});
  await index.close();
  assert.equal(peak, 4);
});
