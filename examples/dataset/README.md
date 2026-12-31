# Dispatch

Run `capillary dev examples/dataset` to browse a million generated parcels. Select **Leeds** and **Heaviest first** to sort a quarter of the manifest. Each request sends at most 100 rows over the bridge. The weight summary includes every matching parcel.

Use `capillary smoke examples/dataset` to check range queries, aggregates and the last page. See the [dataset API](../../docs/dataset.md) and the [Ledger explorer](../ledger/README.md) for CSV input and a ten-million-row workload.

The session handler uses four scan workers at most. For independent reports the example also grants a compute job with the same name. It regenerates a private snapshot on the worker. Try this from a local page.

```js
const report = capillary.dataset("parcels").queryJob(
  {filter: {grams: {greaterThan: 500}}, sum: "grams", limit: 0},
  {priority: "low"}
);
// Call report.cancel() to stop an outstanding report.
const {total, sum} = await report;
```
