import assert from "node:assert/strict";
import { batch, run } from "../renderer/index.js";

const calls = [];
let reply = { results: [{ rows: [{ id: "9007199254740993" }] }] };
globalThis.capillary = { process: { async run(name, request) {
  calls.push({ name, request });
  return reply;
} } };

const args = ["O'Reilly", 3.5, false, null];
assert.deepEqual(await run("notes.find_1", ...args), reply.results[0]);
assert.deepEqual(calls.pop(), {
  name: "capillary-db", request: { operations: [{ name: "notes.find_1", args }], atomic: false },
});
reply = { results: [{ affected: 1 }, { rows: [] }] };
assert.deepEqual(await batch([{ name: "add", args: [42] }, { name: "list" }], { atomic: true }), reply.results);
assert.deepEqual(calls.pop().request, {
  operations: [{ name: "add", args: [42] }, { name: "list", args: [] }], atomic: true,
});

for (const value of [NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, undefined, 1n, {}, []])
  await assert.rejects(run("lookup", value), TypeError);
for (const name of ["SELECT 1", "", "x".repeat(65), 42])
  await assert.rejects(run(name), TypeError);
for (const ops of [[], Array(65).fill({ name: "a" }), [{ name: "a", args: Array(129).fill(1) }],
                   [{ name: "a" }, { name: "b", args: Array(1) }]])
  await assert.rejects(batch(ops));
await assert.rejects(batch([{ name: "a" }], { atomic: "true" }), TypeError);
assert.equal(calls.length, 0);
reply = { error: "database operation 1 failed" };
await assert.rejects(run("lookup"), /operation 1 failed/);
for (reply of [null, {}, { results: [] }, { results: [{}] }])
  await assert.rejects(run("lookup"), /Invalid capillary-db/);
globalThis.capillary.process.run = async () => { throw new Error("Access denied"); };
await assert.rejects(run("lookup"), /Access denied/);
