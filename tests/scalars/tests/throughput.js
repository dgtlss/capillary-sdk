// Compare the cost of delivering 32 verified results. No serial IPC timings here.
// A repeated macOS field read shares one snapshot. Mixed batches run in order.
const read = capillary.reader(["read", "size", "enabled", "limit"]);
const same = Array.from({length: 32}, () => ["read"]);
const names = ["read", "size", "enabled", "limit"];
const expected = [0, 0, false, Number.MAX_SAFE_INTEGER];
const mixed = same.map((_, i) => [names[i % 4]]);
const batches = 200;

async function measure(calls, automatic) {
  const once = async () => {
    if (automatic) {
      const values = await Promise.all(calls.map(([name]) => read(name)));
      if (values.length !== calls.length || values.some((n, i) => n !== (calls === same ? 0 : expected[i % 4])))
        throw Error("Reader value mismatch");
    } else {
      const replies = await capillary.batch(calls);
      if (replies.length !== calls.length ||
          replies.some((r, i) => !r.ok || r.value !== (calls === same ? 0 : expected[i % 4])))
        throw Error("Batch value mismatch");
    }
  };
  for (let i = 0; i < 20; i++) await once();
  const start = performance.now();
  for (let i = 0; i < batches; i++) await once();
  return (performance.now() - start) * 1000 / (batches * calls.length);
}
return {
  batches, batchSize: same.length,
  sameBatchUs: await measure(same, false),
  mixedBatchUs: await measure(mixed, false),
  sameReaderUs: await measure(same, true),
  mixedReaderUs: await measure(mixed, true),
};
