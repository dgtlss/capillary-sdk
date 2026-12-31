# Parallel Blood jobs

Use `capillary.compute` for CPU work that can run from a JSON input alone. The app supplies a Blood function named `app.compute`. A native worker calls it without taking the app session lock. The webview can continue to run ordinary commands while several jobs execute.

Try [Prime Lab](../examples/compute/src/main.blood) from the SDK checkout. Start both counts, then choose **Ping app** or cancel one count.

```sh
./capillary dev examples/compute
./capillary smoke examples/compute
```

## Enable jobs

Add a `compute` object to `capillary.json`. An empty object selects the defaults. Omitting the key leaves the worker code, extra Blood export and renderer method out of the app.

```json
{
  "name": "Prime Lab",
  "id": "dev.capillary.compute",
  "version": "0.1.0",
  "compute": {
    "workers": 2,
    "maxThreads": 4,
    "maxMemoryBytes": 67108864,
    "queue": 8,
    "timeoutMs": 30000,
    "maxInputBytes": 64,
    "maxWork": 10000000
  }
}
```

Grant each window exactly the job names it needs in `app.configure()`.

```blood
capillary.Window {
    title: "Prime Lab"
    commands: ["ping"]
    compute: ["primes"]
}
```

The native host checks the sending window's grants on every submission. Job names follow the command identifier rules, have a maximum length of 50 and cannot start with `cap.`. A command grant and a compute grant are independent. Jobs belong to one document. Closing or navigating its window cancels its outstanding jobs and discards unread results.

## Write the handler

Use the [example implementation](../examples/compute/src/main.blood) for a complete parallel prime counter. The following smaller handler squares an array of bounded integers. Grant `"squares"` and increase `maxInputBytes` for large arrays.

```blood
priv fn square(n: u32) -> u64 {
    n.to_u64() * n.to_u64()
}

pub fn compute(job: capillary.Job) -> capillary.Reply needs { capillary.Compute, std.tasks.Tasks } fails { std.json.Bad } {
    if job.name != "squares" { return capillary.unknown() }
    let numbers = job.decode<Vec<u32>>()?
    if !job.step(numbers.len(), 0) { return capillary.empty() }
    for n in numbers { if n > 1000000 { return capillary.invalid() } }
    capillary.ok(std.tasks.par_map(numbers, square))
}
```

The bridge validates JSON and provides `capillary.Compute` and `std.tasks.PoolTasks`. Each job gets a name and input. It has no session, mutable app state or UI handle. Return a regular `capillary.ok` or `capillary.error` reply. To save a result, send it to an authorized command after the promise resolves. As with other JSON replies, keep integers within JavaScript's safe range.

Call `job.step(work, percent)` **before each bounded chunk**. It charges that chunk's work, records the percentage already completed and returns false when the job should stop. Exit immediately on false. The host discards the handler result when cancellation or a limit has taken effect. Percentages are integers from 0 to 100. Progress only increases. A zero work charge checks cancellation without consuming the budget.

The worker count limits simultaneous job handlers. Blood can also use multiple cores within a job through `std.tasks.par_map` and related functions. Blood controls that pool separately through `BLOOD_THREADS`. Check progress between parallel calls in the parent handler. Keep individual calls short enough for responsive cancellation.

## Dataset jobs

For parallel filtering and aggregation, see [dataset queries](dataset.md#background-queries-and-cancellation). With a job-owned table, call `dataset.handle_job(mut table, job)?` from the authorized handler. For borrowed u32 columns use `dataset.sum_u32_job`. Both use `job.max_threads` as the upper bound on concurrent scan partitions and `job.max_memory_bytes` as a scratch budget. The scheduler continues to order whole jobs by priority. A higher priority does not interrupt a running batch.

When building columns yourself, check their size before allocating. For example, the [Dispatch handler](../examples/dataset/src/main.blood) reserves 20 bytes per parcel and calls `job.step` while generating the columns. Include preparation work when choosing `maxWork`.

## Start, observe and cancel

```js
const task = capillary.compute("primes", 1000000, {
  priority: "normal",
  onProgress(percent) { progress.value = percent; },
});
cancelButton.onclick = () => task.cancel();
try {
  output.value = await task;
} catch (error) {
  output.value = error.code === "cancelled" ? "Cancelled" : error.message;
}
```

The returned promise has an idempotent `cancel()` method. You can also pass `signal: controller.signal` from an `AbortController`. The renderer polls for progress every 25 ms while waiting. Fast jobs may report only 100. Successful completion always reports 100 when a callback is present. Job errors reject with a `CapillaryError`.

TypeScript projects can declare `interface CapillaryJobs { primes(limit: number): number }` in a global declaration file. Include the SDK's `capillary.d.ts` and `compute.d.ts` declarations. The method is optional across builds, so check `if (capillary.compute)` before calling it from shared code.

## Scheduling and limits

All settings are positive integers and apply across the app.

| Setting | Default | Maximum | Meaning |
| --- | ---: | ---: | --- |
| `workers` | 4 | 16 | Concurrent native job handlers |
| `maxThreads` | 4 | 16 | Maximum concurrent scan partitions per dataset job |
| `maxMemoryBytes` | 67,108,864 | 9,007,199,254,740,991 | Per-job encoded input plus reply, and a budget for dataset scratch space |
| `queue` | 32 | 128 | Extra slots beyond the workers |
| `timeoutMs` | 30,000 | 3,600,000 | Wall time from submission, including queue delay |
| `maxInputBytes` | 1,048,576 | 1,048,576 | UTF-8 bytes of encoded JSON per job |
| `maxWork` | 10,000,000 | 9,007,199,254,740,991 | Work units charged per job |

Workers take queued jobs in priority order, highest first, with FIFO order inside each priority. Options are `"high"`, `"normal"` (default) and `"low"`. Running jobs keep their worker. A continuous stream of higher-priority jobs can delay lower-priority work until its deadline.

The native host rejects input or an input-plus-reply size above `maxMemoryBytes` with `memory_limit`. The job receives the byte allowance remaining after input. [Dataset limits](dataset.md#parallel-scans) apply that allowance to transient row IDs, counting-sort storage and partial results. The reply is checked separately after the export. Other handlers can use the same fields to size their own buffers and work groups. Arbitrary app allocations, task runtime memory and custom calls such as `std.tasks.par_map` remain under the app’s control. Use `BLOOD_THREADS` to size the shared Blood pool.

Running, queued and unread jobs share `workers + queue` slots. New submissions can reclaim unread completions after one minute. The host caps retained inputs at 8 MiB and stored results at 16 MiB across the app. Each reply must fit the ordinary 4 MiB host limit. A full pool or exhausted aggregate budget returns `busy`. Other common codes include `forbidden`, `too_large`, `invalid_argument`, `cancelled`, `timeout`, `work_limit` and `runtime`.

**Cancellation is cooperative.** The renderer can reject a timed-out or cancelled job while its native handler finishes the current chunk. Work accounting relies on the app charging appropriate units. An uncooperative handler can hold a worker indefinitely and delay shutdown, which joins the workers. These limits cover scheduling and retained messages. They do not sandbox app code or constrain all temporary allocations.

Use regular `capillary dev` for compute projects. Live Blood replacement and the native-only renderer are unavailable with compute.
