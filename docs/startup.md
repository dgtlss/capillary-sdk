# Profiling macOS webview startup

Measure the first launch separately. From an SDK checkout on a Mac with a desktop session, run

```sh
./capillary smoke templates/basic --script tests/ready.js --repeat 11 --report build/startup.json
./capillary profile templates/basic --repeat 3 --report build/startup-profile.json
```

Each smoke sample starts a fresh process. The first sample follows a build and a headless declaration check. It does not represent a machine with all caches cleared. The [profile command](diagnostics.md) also builds a release to measure installed size. Its startup budget applies to the median across **all** requested launches.

## Reading the report

The macOS smoke host starts a monotonic clock in a native constructor. It records `readyMs` when WebKit finishes navigation to the selected window's validated local document and the host has queued the Blood `.Ready` event. This excludes earlier process loading, the event handler's completion, the smoke script and any subsequent paint. The [default probe](../tests/ready.js) checks the bridge and document after that measurement.

Each sample's `phasesMs` values are consecutive intervals in milliseconds. They add up to that sample's `readyMs`, subject to rounding.

| Key | Interval |
| --- | --- |
| `earlyInit` | Constructor through bundle metadata, optional instance check and dispatch to the state queue |
| `state` | Blood configuration, validation, initial state and decoding the window declarations |
| `appKit` | Remaining launch work until the selected window starts construction, including any earlier windows |
| `webview` | WebKit configuration, bridge installation, view creation and submitting the local request |
| `window` | Native window and any visible hybrid controls, through attaching the view |
| `navigation` | Remaining wait for navigation completion, including any concurrent menu setup and other windows |

AppKit starts on the main thread while the serial worker creates the Blood session and reads the bridge. The table counts overlapping time once. For example, if state setup runs for 12 ms during 50 ms of AppKit startup, only the remaining 38 ms of that work falls under `appKit`. WebKit can likewise load content while the native window is built. A smoke run with `--window` measures the requested window, even if it was initially hidden.

## Keeping launch work small

- Keep `configure()` and `start()` deterministic and free of I/O. Build validation still runs them without a GUI. The host waits for a validated session before launching any window and queues `.Started` before renderer requests.
- Set `visible: false` on [secondary windows](blood.md) and call `ui.open(id)` when needed. Every initially visible window still launches. The [hybrid Settings panel](hybrid-mac.md) is built on first use. An earlier `ui.control` update creates only the addressed control and retains its value.
- Desktop integrations that receive launch events still register at startup. The status item builds its menu on demand. The HTTP and helper-process worker pool starts with the first request. Avoid putting optional service calls in the first screen's critical path.

On macOS, web apps without desktop integrations, hybrid controls or Sparkle queue menu setup on the main thread at the end of the launch callback. This lets WebKit handle pending navigation work sooner. Apps with those features still install menus synchronously during launch. See the [paired navigation measurements](performance.md#packed-replies-and-mac-startup).

## Local measurement

On an Apple M5 running macOS 27.3 with Blood 0.0.26, the first Counter smoke launch after building took **464.8 ms**. The next ten launches had a **206.0 ms** median. Both missed the 150 ms target. The compact release measured 318,437 installed bytes against the 320,000-byte [budget](../benchmarks/budgets/macos-arm64.json). Only smoke builds include phase clocks.

| Phase | First launch (ms) | Median of next ten (ms) |
| --- | ---: | ---: |
| Early initialization | 1.07 | 0.97 |
| State | 0.28 | 0.24 |
| Remaining AppKit setup | 58.32 | 51.99 |
| Webview | 117.25 | 69.28 |
| Window | 35.64 | 16.85 |
| Remaining navigation | 252.19 | 66.42 |

Independent phase medians may sum to a different value than the median total. WebKit setup and navigation accounted for most of the first launch. Caching Counter's declarations would save at most a fraction of a millisecond in this sample.

A separate local experiment alternated serial and overlapping initialization with the same compiled Blood library and web assets for each pair. After one excluded launch per variant, ten launches per variant gave Counter medians of 207.1 ms serial and 207.6 ms overlapping. With the [million-row Ledger initializer](../benchmarks/ledger/capillary/src/main.blood) and a [minimal page](../tests/scalars/web/index.html), the corresponding medians were 225.3 and 210.8 ms. The overlap helped the larger initializer. Counter showed no measurable speedup.
