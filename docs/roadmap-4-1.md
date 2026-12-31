# Development milestone 4.1 performance guide

Capillary 4.1.0 uses Blood 0.0.26. Existing 4.0 projects can rebuild without changing their handlers. Release builds now default to balanced optimization. If your Mac app needs the previous size settings, choose compact. Measure a packaged release when selecting a profile.

## Choose a profile

```sh
./capillary build examples/ledger --profile performance
./capillary package examples/ink --profile compact
```

Set `"profile": "performance"` in the project manifest to carry that choice into distribution builds. Command-line overrides last for one build. See [compiler flags and defaults](cli.md).

## Scan data in Blood

Use [dataset.sum_u32](dataset.md) to sum one category over a half-open day range in three existing columns. The [ledger benchmark](../benchmarks/ledger/capillary/src/main.blood) shows the complete call, including argument decoding. For a general table, use `Table.query` to combine filtering and numeric aggregation without materializing a page of matching rows. The general table API keeps its cache and overflow checks.

## Read one field

For the [Counter source](../templates/basic/src/main.blood), add the following setting to the top level of its project manifest. Counter already grants `read` in `Window.commands`.

```json
{
  "scalarReads": {
    "read": {"field": "count", "type": "i64"}
  }
}
```

The existing call stays the same.

```js
const count = await capillary.invoke("read");
```

Each of the 1–64 entries binds a command to one field of `app.State`. Use `i64`, `u64`, `bool` or `length` for a vector length. Blood checks the field type at compile time. A getter accepts only a missing or null payload and rejects integers outside the JavaScript safe range with `range`. The generated getter takes precedence over the handler for that invocation. Keep validation, filtering, access decisions beyond the window grant and side effects in ordinary handlers.

On macOS, the host passes only the granted field indexes to the page. It checks the sender and command, then reads the field directly if the state queue is idle. Earlier work sends the read through the regular queue. App handlers always stay off the UI thread. Windows, Linux, live Blood reload and mixed command batches use the same generated getters through the ordinary protocol. Try the [cross-platform test app](../tests/scalars/src/main.blood) and regenerate your declarations after editing the manifest.

```sh
./capillary smoke tests/scalars
./capillary types tests/scalars --window main
```

## Reduce crossings

- Use a [live snapshot](state.md#read-a-live-snapshot) when many components need the latest published value. After the initial read, accessing `current` is local. [Pulse](../examples/pulse/web/main.js) shows disposal.
- Use a [reader](state.md#automatically-batch-independent-reads) for independent commands scheduled together. Calls share one request per group of up to 64. An entire group of identical argument-free macOS scalar reads can share one authorized result.
- For writes and dependent reads, use an explicit ordered batch or await the write first. Batch preflight covers all command grants. Handlers do not roll back earlier mutations.

See [the matched Electron and Tauri measurements](comparison-4-1.md). Run [the benchmarks](performance.md) on your own hardware before choosing between these paths. A local snapshot, a shared batch result and an independent round trip measure different operations.
