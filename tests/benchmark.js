// Serial latency and per-command cost with one batch in flight.
const read = async () => {
  if (await capillary.invoke("read") !== 0) throw new Error("Unexpected counter value");
};
for (let i = 0; i < 50; ++i) await read();
const calls = 1000;
const start = performance.now();
for (let i = 0; i < calls; ++i) await read();
const roundTripUs = (performance.now() - start) * 1000 / calls;
const commands = Array.from({length: 32}, () => ["read"]);
await capillary.batch(commands);
const before = performance.now();
for (let i = 0; i < 100; ++i) {
  const replies = await capillary.batch(commands);
  if (replies.length !== commands.length || replies.some(r => !r.ok || r.value !== 0)) throw Error("Batch mismatch");
}
return {calls, roundTripUs, batchSize: commands.length,
  batchCommandUs: (performance.now()-before)*1000 / (100*commands.length)};
