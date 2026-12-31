# Columnar datasets in Blood

[Dispatch](../examples/dataset/README.md) keeps a million parcel records in three native columns. The renderer requests one page at a time. [Ledger](../examples/ledger/README.md) uses the same API for imported and generated transactions.

```sh
capillary new Shipments --template dataset
capillary test Shipments
capillary smoke Shipments
capillary dev Shipments
```

## Connect a table

Add `"engines": ["dataset"]` to `capillary.json` and `Dep { name: "dataset" }` beside the Capillary dependency in `src/package.blood`. Give each reader window the command `"parcels.query"`. Store a `dataset.Table` in the app state and pass matching invocations to `dataset.handle(mut state.parcels, req)?`. See [the complete handler](../examples/dataset/src/main.blood).

```blood
let parcels = dataset.Table.new()
assert parcels.add_number("grams", [800i64, 250, 700])
assert parcels.add_labels("depot", ["York", "Leeds"], [0u32, 1, 0])
assert parcels.add_text("reference", ["A", "B", "C"])
```

Transfer an existing column with `move`. Each addition returns false on a duplicate or empty name, inconsistent row count, invalid dictionary code or out-of-range number. Build a replacement table before assigning it to the session. Replacing it drops the old columns and cached view. Use ordinary `capillary dev` because the table has no live-state JSON representation.

## Query from a local page

```js
const parcels = capillary.dataset("parcels");
const page = await parcels.query({
  filter: {depot: "York", grams: {greaterThan: 300, lessThan: 900}},
  sort: "grams", direction: "desc", offset: 0, limit: 1, sum: "grams"
});
// page.total is 2, page.sum is 1500 and page.rows[0].reference is "A".
const york = parcels.filter({depot: {contains: "yor"}}).sort("grams");
const lightest = await york.range(0, 1);
const weight = await york.sum("grams");
const count = await york.count();
```

- Filters are combined with AND. Strings and integers compare exactly. `contains` lowercases both strings before matching. Bounds are exclusive. The shorthand methods return a new view when filtering or sorting.
- Sorting is stable, ascending by default. Text uses lexical order. Numeric values and running sums must fit JavaScript’s safe integer range. Use integer minor units for currency.
- Offsets start at zero. The default page size is 50. The maximum is 500 and the bridge reply limit is 4 MiB. Use zero to request totals only. An omitted sum returns zero. Reading past the last record yields an empty page.
- Granting the command exposes the whole table to the window. Apply access restrictions before constructing columns. A renderer filter is a presentation choice.

## Query a table in Blood

`Table.query` and `dataset.handle` use the same query engine. The native method returns `Option<dataset.Page>`. Invalid queries and unsafe running sums return `None`. For a totals-only query, set `limit` to zero. Each column still has a name and empty value arrays.

```blood
let q = dataset.Query {
    filters: [
        dataset.Filter { column: "grams", op: "greaterThan", number: 300 },
        dataset.Filter { column: "grams", op: "lessThan", number: 900 }
    ],
    limit: 0, sum: "grams"
}
let .Some(totals) = parcels.query(q) else { return capillary.invalid() }
// totals.total == 2 and totals.sum == 1500
```

On a cache miss, totals-only queries can count and sum in a single pass without building a row index or evicting the cached page. This covers numeric `equal`, `greaterThan` and `lessThan` filters on up to two distinct columns, including repeated bounds in any order. The sum can use a third column. When the largest absolute amount times the number of source rows is at most 9,007,199,254,740,991, every running sum is safe in any order. Otherwise the engine uses the regular checked sum in the requested order. A later cancellation cannot rescue an unsafe intermediate sum. Text filters and more complex queries also use the regular path.

## Sum borrowed u32 columns

Use `dataset.sum_u32(categories, days, amounts, category, first, end)` for an exact native total over three existing `[u32]` slices. All three scalar arguments are `u32`. The day interval includes `first` and excludes `end`.

```blood
let categories = [7u32, 7, 8, 7]
let days = [10u32, 11, 11, 12]
let cents = [500u32, 250, 90, 800]
let .Some(total) = dataset.sum_u32(categories, days, cents, 7, 10, 12) else {
    return capillary.invalid()
}
// total == 750u64
```

The function validates equal lengths before checking the interval. Unequal lengths or a sum exceeding `u64` return `None`. Empty inputs, no matches and `first >= end` yield `Some(0)`. Each nonempty interval scans the columns afresh without allocating or caching. For up to 2³² − 1 rows, the maximum sum is (2³² − 1)², which fits in `u64`. Longer slices use checked addition. A native total can exceed JavaScript’s safe integer range. Send such values as decimal strings if the renderer needs the exact result.

## Parallel scans

Declare `needs { std.tasks.Tasks }` on the app handler. The dataset engine enables Blood’s task pool in the bridge. In standalone tests, use `provide { std.tasks.PoolTasks } { ... }`. The existing `Table.query`, `dataset.handle` and `dataset.sum_u32` entry points remain sequential and require no task service.

```blood
let limits = dataset.Limits { max_threads: 4, max_memory_bytes: 67108864 }
let .Some(page) = parcels.query_parallel(q, limits) else { return capillary.invalid() }
let .Some(total) = dataset.sum_u32_parallel(categories, days, cents, 7, 10, 12, limits)
    else { return capillary.invalid() }
```

For an ordinary renderer query, use `dataset.handle_parallel(mut state.parcels, req, limits)?` in place of `dataset.handle`. The request, grants and response shape stay the same. The caller waits for the workers to finish before releasing the session.

* Each batch contains up to 1,048,576 rows. The engine divides it into contiguous ranges with at least 65,536 rows per worker. It takes the smallest of the available Blood pool width, requested thread limit, 16 and the number of partial results that fit in memory. A single worker or a small batch uses a serial loop. Source columns are borrowed throughout.
* Numeric totals use the same eligibility checks as `Table.query`. Unsorted numeric pages count each range first, then revisit only ranges overlapping the requested page. Results merge in source order and leave the previous cached view intact. Sorted pages, text predicates, complex filters and sums requiring ordered checks use the regular query path.
* `Limits {}` defaults to four threads and 64 MiB. The byte limit covers partial results (8 bytes per u32 sum, 16 bytes per table aggregate), page row IDs and the estimated row index and counting-sort arrays on the regular path. The engine allows for all source rows on that path, even if a view could be reused. If row IDs or these sorting arrays exceed the budget, the parallel API returns `None`. A small remaining budget reduces parallelism. Source columns, cached views, output cells, text operations, allocator overhead and runtime memory sit outside this estimate.

### Scan timings

On one Apple M5 with Blood 0.0.26 and the `performance` profile (`--opt 3`), three runs of a million rows gave median times of **94–100 µs** for `sum_u32_parallel` with four workers and **173–175 µs** for `sum_u32`. Parallel p95 varied from 137 to 201 µs. One run with the default `balanced` profile (`--opt s`) gave a 169 µs parallel median and a 568 µs sequential median.

Each run used the [Ledger generator](../benchmarks/ledger/capillary/src/main.blood), 50 warm-up pairs and 2,000 timed pairs, alternating which scan ran first. The category cycled through 0–15 and the day range was `[30, 190)`. Every pair compared the two totals. The timer included partitioning, dispatch and reduction. The 12 MB of input stayed resident, with normal CPU caching and no result cache. Setup, JSON and bridge latency were excluded.

## Background queries and cancellation

`capillary.dataset("parcels").queryJob` runs an **independent compute job**. Enable [compute](compute.md), grant `compute: ["parcels.query"]` to the window and handle the name in `app.compute`. This grant is separate from `commands: ["parcels.query"]`. The method is available in compute builds for dataset names up to 44 characters. It sends the query parameters only.

```js
const task = capillary.dataset("parcels").filter({grams: {greaterThan: 500}})
  .queryJob({limit: 0, sum: "grams"}, {priority: "low", onProgress: console.log});
cancelButton.onclick = () => task.cancel();
const {total, sum} = await task;
```

Use `dataset.handle_job(mut table, job)?` with a table owned by the job. [Dispatch](../examples/dataset/src/main.blood) builds its own deterministic snapshot and checks cancellation during loading. The optional final argument to `handle_job` and `query_job` reserves bytes for job-owned buffers before calculating the available scan budget. A compute worker cannot access session state. For already resident data that must reflect session edits, use the ordinary command with `handle_parallel`.

Blood callers can use `table.query_job(q, job)` or `dataset.sum_u32_job(job, categories, days, cents, category, first, end)` with `needs { capillary.Compute, std.tasks.Tasks }`. The helpers read the host’s thread and memory settings. They charge one work unit per source row before each batch and return `None` if the host requests a stop. The general query path charges the full table before starting and runs as one unit. A long sort can delay cancellation. The host discards cancelled results.

## Cost and limits

The source columns reside in RAM. Virtualization bounds the page transferred and rendered. A number uses eight bytes and a dictionary code uses four, plus the shared labels. Unfiltered, unsorted paging needs no row index. On the regular path, filtering or sorting allocates up to four bytes per source row for row IDs. Counting sort uses an additional output index and counters for narrow integer ranges and small dictionaries. Wide ranges and free text use a comparison sort. The most recent page’s filter and sort, plus one aggregate, are reused across page changes.

A table holds up to 128 columns and 2³² − 1 rows subject to available memory. Each query accepts up to 32 predicates. Session queries can delay other commands. Use [compute jobs](compute.md) for independent CPU work, [search](search.md) for an inverted index or [buffers](buffers.md) to read binary ranges directly.
