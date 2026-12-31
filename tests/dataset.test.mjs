import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const read = name => readFileSync(new URL("../renderer/" + name, import.meta.url), "utf8");

function install(post, compute = true) {
  const context = {setTimeout, clearTimeout, TextEncoder};
  const metadata = {window: "main", app: {}, transport: {postMessage: async line => {
    const [name, json] = line.split("\n");
    return JSON.stringify({ok: true, value: await post(name, JSON.parse(json))});
  }}};
  runInNewContext(read("dataset.js"), context)(metadata);
  const bridge = read("bridge.js").replace("/* CAP_COMPUTE */", compute ? read("compute.js") : "");
  runInNewContext(bridge, context)(metadata);
  return context.capillary.dataset;
}

test("queryJob uses compute priorities with the same predicates and page as query", async () => {
  const calls = [];
  const result = {total: 2, sum: 3, columns: [{name: "n", numbers: [1], texts: []}]};
  const ds = install((name, input) => {
    calls.push([name, input]);
    if (name === "sales.query") return result;
    if (name === "cap.compute.poll") return {ok: true, value: result};
    return 24;
  })("sales").filter({n: {greaterThan: 0}}).sort("n", "desc");
  const q = {offset: 1, limit: 1, sum: "n"};
  const expected = await ds.query(q);
  const job = ds.queryJob(q, {priority: "high"});
  assert.deepEqual(await job, expected);
  assert.equal(expected.rows[0].n, 1);
  assert.equal(calls[0][0], "sales.query");
  assert.deepEqual(calls[1], ["cap.compute.2.sales.query", calls[0][1]]);
  assert.deepEqual(calls[2], ["cap.compute.poll", 24]);
  job.cancel();
});

test("background cancellation propagates to the owner without a session command", async () => {
  const calls = [];
  const ds = install((name, input) => {
    calls.push([name, input]);
    return 123;
  })("sales");
  const job = ds.queryJob({}, {priority: "low"});
  job.cancel();
  job.cancel();
  await assert.rejects(job, {code: "cancelled"});
  assert.equal(calls[0][0], "cap.compute.0.sales.query");
  assert.deepEqual(calls[1], ["cap.compute.cancel", 123]);
  assert.equal(calls.length, 2);
  await assert.rejects(ds.queryJob({}, {signal: AbortSignal.abort()}), {code: "cancelled"});
  assert.equal(calls.length, 2);
});

test("session-only builds and names over the compute limit retain query", async () => {
  for (const ds of [install(null, false)("sales"), install(null)("a".repeat(45))]) {
    assert.equal(ds.queryJob, undefined);
    await assert.rejects(ds.query({limit: 501}), /limit/);
  }
});
