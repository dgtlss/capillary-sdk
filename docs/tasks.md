# Background tasks

Use `capillary.tasks.run` to build and query a file index on native workers while the window stays interactive. The workers reuse the [compute scheduler](compute.md) and the [Blood search engine](search.md). They start on first use and stay alive until the app shuts down.

## Enable tasks

Add this key to `capillary.json`. An empty object selects the same defaults.

```json
{
  "tasks": {
    "workers": 8,
    "maxThreads": 8,
    "queue": 32,
    "timeoutMs": 30000,
    "cpuMs": 30000,
    "maxMemoryBytes": 67108864,
    "maxInputBytes": 1048576,
    "maxWork": 10000000
  }
}
```

Grant each window the exact jobs it may submit in `app.configure()`.

```blood
capillary.Window {
    title: "Notes"
    compute: ["indexFiles", "search"]
}
```

The host checks these grants even for direct bridge messages. A command grant alone cannot run a task. Built-in tasks need no `app.compute` handler or separate `engines` entry. Shared renderer code can check `if (capillary.tasks)` before use. Use regular `capillary dev` for task projects. Live Blood replacement and the native-only renderer are unavailable.

## Index text files

Pass a `FileList` from a file input or an array of web `File` objects. This works across the three desktop hosts. The following example runs without a picker.

```js
const directory = [
  new File(["Board meeting notes"], "monday.txt"),
  new File(["Train times"], "travel.txt"),
];
const task = capillary.tasks.run("indexFiles", {
  directory,
  concurrency: 8,
  priority: "low",
  onProgress(percent) { console.log(percent); },
});

const index = await task;
try {
  const hits = await index.search("meeting", { limit: 10, priority: "high" });
  for (const hit of hits) console.log(hit.id, hit.score);
} finally {
  await index.close();
}
```

Call `task.cancel()` to stop a run or supply an `AbortSignal` in `signal`. Cancellation rejects with a `CapillaryError` whose code is `cancelled`. Progress increases from 0 to 100 as batches complete. You can also supply scheduling options in the third argument to `run`. These override the same keys in the input.

On macOS and Windows, `directory` can also be a string such as `"notes"`. This selects a flat directory of UTF-8 text files in the app's file store. Enable `"services": {"fs": true}` and add `permissions: [.FileSystem]` to that window. The existing [filesystem service](renderer.md) checks every list and read. A subdirectory, unreadable file or failed read stops the run. Absolute host paths and traversal are unavailable. To include nested paths, pass files from a directory picker that supplies `webkitRelativePath`.

Use up to 4,096 distinct files. The relative path, or the file name when the relative path is empty, becomes both the ID and title. It must fit in 256 UTF-8 bytes. Each text body must fit in 256 KiB. Web files use `File.text()` decoding. The renderer reads files in bounded groups and sends JSON batches to the native pool. The workers tokenize, rank and generate highlights. They retain the inverted index in memory between queries.

## Search and release an index

`index.count` is the number of files indexed. The following calls are equivalent.

```js
await index.search("desktop", { fuzzy: true, limit: 5 });
await capillary.tasks.run("search", { index, text: "desktop", fuzzy: true, limit: 5 });
```

Each returns a cancellable promise of [search hits](search.md) with an ID, title, score and highlight spans. Query text is limited to 512 UTF-8 bytes and eight distinct terms. The limit defaults to 20 and ranges from 1 to 100. Results merge by descending score, breaking ties in file order. Fuzzy matching applies the search engine's expansion limit separately to each partition.

An index belongs to its creating document. Other windows and replacement documents cannot search or close it. Await `index.close()` when finished, including when replacing an index after edits. Closing twice is safe. Finish or cancel outstanding searches before closing. Navigation and window closure cancel pending work and release all retained indexes. Failed groups release their partial results. Relaunching the app requires a fresh index.

## Share a binary buffer

Grant `"sumBytes"` in the window's `compute` list and grant that same window a [named buffer](buffers.md). For example, a project with the `labels` buffer from the [Waveform example](../examples/buffers/capillary.json) can sum its unsigned bytes on a worker.

```js
const total = await capillary.tasks.run("sumBytes", { buffer: "labels" });
```

The bridge carries the buffer name and the numeric reply. The worker maps the packaged resource or pins one published immutable snapshot for its entire scan. A later publication cannot change a scan already in progress. An undeclared, inaccessible or unpublished buffer returns `buffer_unavailable`. The scan charges one work unit per byte. Increase `maxWork` before scanning buffers larger than the default work allowance.

## Scheduling and limits

The scheduler runs high, normal and low priority work in that order, FIFO within a priority. Running jobs keep their worker. A group automatically partitions work across at most `min(concurrency, workers, maxThreads)` lanes. The default concurrency is the configured pool width. Values from 1 to 16 are accepted. Two searches can work on different partitions at once. Reads of the same Blood index wait for its current borrower.

- `workers`, `queue`, `maxThreads`, `maxInputBytes`, `timeoutMs`, `maxMemoryBytes` and `maxWork` use the [compute limits](compute.md#scheduling-and-limits). Task builds default to eight workers and eight threads. Running, queued and unread jobs share the same slots. A full pool returns `busy`.
- `timeoutMs` includes queue time. The renderer also applies this deadline to the entire index or search operation, including file reads. Cancellation discards late reads. Native cancellation is cooperative and may finish the current document, query or 64 KiB buffer chunk first.
- `cpuMs` accepts 1 to 3,600,000 milliseconds. The host checks worker thread CPU time at checkpoints and on return from each job. Extra threads spawned by custom handlers have separate CPU clocks. A rejected job returns `cpu_limit`.
- Indexing charges the encoded batch size against `maxWork`. A search charges its encoded request and the indexed batch size per partition. The renderer checks the combined indexing work before submitting successive batches.
- Indexing reserves 4 KiB plus 32 times the encoded batch size for retained search structures, in addition to input bytes. The renderer checks combined reservations against `maxMemoryBytes`. The host checks each batch separately and caps all retained reservations at 128 MiB and 256 partitions across the app. This estimate covers typical search structures. It does not measure process memory, temporary allocations or renderer memory. Buffer scans require room for both the buffer and request.
- To run custom [Blood jobs](compute.md), also declare `"compute": {}` and implement `app.compute`. Call `capillary.tasks.run(name, value, options)` or `capillary.compute(name, value, options)`. Both features share one pool, so duplicate settings must agree. The built-in names `indexFiles`, `search` and `sumBytes` are reserved when tasks are enabled.

From an SDK checkout, run `python3 tests/tasks_smoke.py` to exercise real Blood workers, the desktop bridge, cancellation and both buffer types.
