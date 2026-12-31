import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

function run(value) {
  const input = JSON.stringify(value);
  return JSON.parse(execFileSync(process.env.CAPILLARY_PLUGIN_HELPER, [], { input, timeout: 5000 }));
}

const info = run("about");
assert.deepEqual(Object.keys(info).sort(), ["logicalCores", "memoryMiB"]);
for (const value of Object.values(info)) assert(Number.isSafeInteger(value) && value > 0);
assert.throws(() => run("invalid"), { status: 1 });
