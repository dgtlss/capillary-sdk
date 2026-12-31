// Longer companion to benchmark.js for distinguishing small changes in batch cost.
// Run on templates/basic. Every ordinary read must execute and return zero.
async function measure(size) {
  const commands = Array.from({length: size}, () => ["read"]);
  async function once() {
    const replies = await capillary.batch(commands);
    if (replies.length !== size || replies.some(r => !r.ok || r.value !== 0)) {
      throw new Error("Batch mismatch");
    }
  }
  for (let i = 0; i < 30; ++i) await once();
  const groups = 800;
  const start = performance.now();
  for (let i = 0; i < groups; ++i) await once();
  return (performance.now() - start) * 1000 / (groups * size);
}

async function serial(calls) {
  const start = performance.now();
  for (let i = 0; i < calls; ++i) {
    if (await capillary.invoke("read") !== 0) throw new Error("Unexpected counter value");
  }
  return (performance.now() - start) * 1000 / calls;
}

await serial(50);
return {
  firstUs: await serial(1000),
  sustainedUs: await serial(3000),
  batch32CommandUs: await measure(32),
  batch64CommandUs: await measure(64),
  batch1CommandUs: await measure(1),
};
