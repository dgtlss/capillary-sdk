# Persistent network jobs

Use `capillary network jobs` for a bounded HTTP download, a receive-only WebSocket exchange or a series of conditional snapshot downloads. A separate scheduler can continue after the desktop app quits. Starting an app, inspecting a project and adding a job make no network requests. No service, login item or wake timer is installed.

## Run a queue

Use Python 3.9+ and install Go 1.26+ for `run` and `helper`. The first Go build may fetch pinned dependencies. Review the exact destinations and limits in [network.json](network.md) before running work. Try the [loopback example](../examples/jobs/README.md) to exercise this offline with cached dependencies.

In a project with a reviewed `catalog` sync endpoint, use a persistent, dedicated, empty directory. This POSIX example assumes the SDK launcher is on PATH.

```sh
queue="$HOME/.my-catalog-queue"
mkdir -m 700 "$queue"
capillary network jobs enqueue catalog --directory "$queue" --runs 3 --interval 60 --retries 2
capillary network jobs run --directory "$queue" --wait 180 --limit 9
capillary network jobs list --directory "$queue"
```

Copy the ID from the enqueue response into `id`. Run the following commands from another terminal to inspect an active job or read a complete snapshot.

```sh
capillary network jobs status "$id" --directory "$queue"
capillary network jobs result "$id" --directory "$queue" > catalog.bin
```

To stop work, run `capillary network jobs cancel "$id" --directory "$queue"`. To delete a terminal job and its result, use `capillary network jobs forget "$id" --directory "$queue"`. You can also supply a project directory after the endpoint or job ID, or directly after `run` or `list`.

- Keep the directory outside the project and all renderer-accessible storage. Use local disk and a separate directory for each resolved project path and app ID. On Unix the current user must own it and no other user may have access. On Windows set a current-user ACL. The SQLite database, ETags, staged transfers, results and optional desktop replies are plaintext. Treat them as private. The queue assumes trusted local storage and does not isolate other programs running as the same OS user.
- Up to 128 jobs, including history, can coexist. Use `forget` to free slots. Size the disk for complete and in-progress results. JSON escaping and base64 can expand the stored WebSocket output beyond the raw payload limit. Interrupted cleanup may leave obsolete files or temporary build directories. Retire an unused queue by stopping the scheduler and removing its dedicated directory.
- The CLI validates named endpoints and pins a digest of the name and effective settings at submission. Each scheduler invocation reads the reviewed configuration once. A missing or changed endpoint fails an eligible job before any request. Submit a new job after reviewing changes. Plain HTTP and WS are restricted to literal IPv4 loopback fixtures with an explicit port and require `--allow-loopback` on enqueue, helper build and scheduler run. Review HTTPS and WSS destinations yourself, including where DNS points.
- Background jobs never send WebSocket payloads, accept arbitrary headers or perform OAuth. Use the [foreground clients](network.md) when those actions are necessary. Only use endpoints safe to repeat. A crash after a remote request can cause a second request.

## Scheduling and results

| Option | Behavior |
| --- | --- |
| `enqueue --delay N` | First attempt in 0–86,400 seconds. Defaults to immediate. |
| `enqueue --retries N` | 0–5 additional attempts after a failed transfer. Defaults to zero. Waits 1, 2, 4, 8 and 16 seconds. |
| `enqueue --messages N` | Receive 1–256 socket messages, default 1. A retry starts a fresh connection. |
| `enqueue --runs N --interval S` | Sync only. Request 1–1,440 successful refreshes, default 1. Wait 1–3,600 seconds after each successful refresh, default 60. The retry budget resets on success. |
| `run --limit N` | Process at most 1–1,440 due jobs or attempts per invocation, default 16. One transfer at a time, earliest deadline first. |
| `run --wait S` | Zero drains currently due work and exits. A positive value polls for up to 86,400 seconds, even when the queue is empty. An attempt started within that window can finish afterward. |
| `run --desktop NAME` | Also admit and process requests for a specific desktop helper. Requires the matching process service in the project. |

One scheduler owns a queue at a time. Start it manually or through your own OS scheduler with the same directory and trusted project. Each attempt has the endpoint's time and byte limits plus a two-second process watchdog allowance. Builds take additional time. No work runs during sleep or between invocations. Deadlines persist as Unix timestamps and depend on the system clock. Missed intervals do not cause catch-up bursts.

`run` writes a JSON line for each processed job. Its exit code indicates scheduler errors. Check the individual states for transfer failures. `list` returns a JSON array and `status` returns one JSON object. States are `queued`, `running`, `retrying`, `cancelling`, `cancelled`, `succeeded` and `failed`. The `due` field holds the next eligible time or null. `attempts` counts started transfers, `completed` counts successful runs and `bytes` counts staged output for the current or latest attempt, including socket framing as JSON lines. A successful HTTP 304 has zero new bytes.

`result` writes the latest complete raw HTTP body or [WebSocket JSON lines](network.md) to standard output when `hasResult` is true. Treat network output as untrusted. The scheduler streams to a new private file and commits its reference with the ETag only after a complete transfer. Sync reuses the validator across scheduler restarts. A 304, cancellation or later failure leaves the previous complete result readable. Exhausting retries ends the job.

Cancelling a queued job is immediate. An active worker is stopped at the next poll and its partial download is discarded. Completion and cancellation are serialized. A terminal job keeps its state. After an interrupt or crash, the next scheduler discards unfinished output, finalizes pending cancellations and requeues interrupted work from the beginning. Interruptions count as starts without spending the transfer retry budget. There is no byte-range resume, upload or conflict resolution.

## Give a desktop window access

The [Bulletin example](../examples/jobs/README.md) uses the [macOS](services-mac.md) or [Windows](services-windows.md) process service. Declare `"services": {"process": ["capillary-jobs"]}` in the manifest and grant `.Process` only to a trusted Blood window. All scripts in that window can call every declared process helper. The example grants no HTTP or filesystem access.

Build with `capillary network jobs helper catalog --directory "$queue" --app`. This creates a local development app under `.capillary/jobs`, with ad hoc signing on macOS. Omit `--app` to produce only the helper in the queue directory. Its binary embeds the absolute local mailbox path for this one endpoint. Keep it local and rebuild after moving the queue or changing endpoint settings. A standard app build omits the helper. There is no portable installer or Linux process service for this integration.

Start `capillary network jobs run --directory "$queue" --desktop catalog --wait 300`. The page can then use the two allowed requests.

```js
const request = await capillary.process.run("capillary-jobs", "submit")
const latest = await capillary.process.run("capillary-jobs", "status")
```

The [helper](../netkit/helper/main.go) publishes only a fresh random ID in a fixed, app-scoped mailbox. Concurrent submissions coalesce until the scheduler publishes the terminal reply. The helper needs local filesystem hard-link support. It accepts no URL, path, endpoint name, job settings or arbitrary job ID. **Never bundle the internal network worker as a process service.** The scheduler resolves the endpoint independently and runs one attempt, with one message for a socket.

Poll status to see `idle` before submission, `waiting` before admission, or the latest job status. A successful result up to 65,536 bytes also includes `base64`. Larger results stay available to the CLI. Only the latest desktop reply is visible to the window. A full queue needs manual cleanup before another request can be admitted. Stopping the app leaves any pending request in place.

## Verification

```sh
(cd netkit && go test ./... && go vet ./...)
python3 tests/network_test.py
CAPILLARY_TEST_JOBS=1 python3 tests/network_desktop_test.py
```

The optional last test needs a macOS or Windows desktop session and the native build toolchain. It exercises the webview, bundled helper and external scheduler with a disposable loopback server.
