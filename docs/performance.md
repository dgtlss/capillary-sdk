# Measuring Capillary

See the [1.1 Ledger comparison](performance-comparison.md) for Capillary, Electron and Tauri results, CPU time, estimated energy, source downloads and automated release checks. The [1.0.0 benchmark](ledger-benchmark.md) and earlier development measurements retain their original labels.

Run from an SDK checkout with a desktop session.

```sh
python3 tools/benchmark.py
# Or choose the sample count
python3 tools/benchmark.py --runs 20
```

On Windows use `py -3 -X utf8 tools\benchmark.py` in the [x64 developer prompt](windows.md#prepare-a-development-machine). On headless Linux use `dbus-run-session -- xvfb-run -a python3 tools/benchmark.py`. The script runs core checks, starts Counter repeatedly in the real system webview and packages the templates. Find the raw samples, platform details and summary in `build/benchmark-<system>-<arch>.json`.

## What each number means

- **Navigation** starts at a native constructor on macOS, entry into `main` on Linux or desktop initialization on Windows, and ends at the webview’s navigation-finished callback. It includes application setup, system webview creation and loading local assets. It excludes compilation, process loading before that timer and work after navigation, including the final screen paint. The timer runs in the smoke build.
- **Renderer round trip** measures an awaited `capillary.invoke("read")` through the JavaScript SDK, system webview messaging, worker queue, Blood handler and return path. Each launch warms up with 50 calls, then measures a batch of 1,000 serial calls with `performance.now()`. Each reported sample is the average for one batch. [Test source](../tests/benchmark.js)
- **Native call** times the C adapter calling the compiled Blood handler, checking the reply and freeing its buffer. Each process measures 100,000 serial calls. This excludes webview messaging and thread scheduling. [Native harness](../tests/runtime.c)
- **Installed size** sums the byte lengths of regular files in the release, including executable, bridge, artwork, metadata and any platform-specific files such as the Windows DLL or Mac signature. The archive column measures the ZIP or compressed tarball. Shared OS libraries, filesystem allocation overhead and runtime memory are outside these figures.

## Packed replies and Mac startup

The [paired measurements](../benchmarks/results/macos-arm64-packed-pairs.json) compare `b41d0c7` with `0b9cf50` on an Apple M5 with macOS 27.3 and Blood 0.0.26. Each pair launched both builds, reversing the order each round. We excluded one warmup pair per test. The [longer IPC test](../tests/batch-throughput.js) used 20 pairs. A separate navigation test used 30 pairs with no timed IPC.

| Median | Before | Updated |
| --- | ---: | ---: |
| Counter startup through navigation | 182.96 ms | 179.27 ms |
| Ordinary Counter serial read, first 1,000 calls | 78 µs | 79 µs |
| Single-command batch | 64.38 µs | 66.25 µs |
| Batch of 32, per command | 2.461 µs | 2.324 µs |
| Batch of 64, per command | 1.289 µs | 1.211 µs |

The [new reply format](state.md#batch-commands) reduced the JSON reply for 32 zero results from 725 to 107 bytes. All 32 handlers ran. That batch took less time in 19 pairs and tied in one. Single calls showed no speedup. [Scheduling menu setup](startup.md) reduced navigation time in 20 of 30 pairs. The 2 µs goal for batches of 32 and 150 ms startup goal remain open.

The [standard 15-launch SDK run](../benchmarks/results/macos-arm64-sdk-packed.json) passed the existing budget. Its shorter batch test again measured 2.5 µs per command. One 1 ms timer step changes that average by 0.3125 µs, compared with 0.0391 µs for the longer test. The compact Counter release occupies 319,680 bytes, up 673 bytes and still below 320,000.

The [release Ledger run](../benchmarks/results/macos-arm64-ledger-packed.json) measured 71 µs for the initial serial scalar read and 52 µs later. Both missed 50 µs. The million-row query took 166.7 µs including IPC on the first pass and 135.4 µs on the second. Only the second met 150 µs. The performance-profile Ledger grew from 703,329 to 720,402 installed bytes. This run used Capillary alone, with 15 measured launches and five warm builds.

The [Windows x64 SDK run](../benchmarks/results/windows-x64-sdk-packed.json) on Windows Server 2022 passed all five [hosted-runner limits](../benchmarks/budgets/windows-x64.json). It measured 9.64 µs per command in a batch of 32. This was a standalone run on different hardware.

## Ordered batches after 5.0

On an Apple M5 with macOS 27.3 and Blood 0.0.26, the new [batch encoding](state.md) reduced a group of 32 ordinary `read` commands from 961 to 161 UTF-8 bytes of JSON request data. This excludes the command header, transport framing and reply. All 32 handlers still run. The SDK uses the original format for groups with arguments.

We paired builds of Counter at `2698887` (5.0.0) and `d2718a7`, reversing launch order each round. After one excluded warmup pair, both the 32-command and 64-command cases were faster in all 15 pairs. These are medians in microseconds per command, including checking every result. See [raw samples and warmups](../benchmarks/results/macos-arm64-batch-pairs.json).

| Ordinary Counter workload | 5.0.0 | Updated | Change |
| --- | ---: | ---: | ---: |
| First 1,000 serial reads after 50 warmups | 79.00 | 79.00 | Unchanged |
| Batch of 32 | 2.734 | 2.500 | 8.6% lower |
| Batch of 64 | 1.406 | 1.309 | 6.9% lower |

The [longer test](../tests/batch-throughput.js) follows the first serial reads with 3,000 more, then measures groups of 32, 64 and 1 in that order. Each size gets 30 warmups and 800 measured groups, one group in flight. A group of 32 took 80 µs at the median. A caller waiting for a single result waits for the whole group. The 32-command target remains **under 2 µs per command**.

The [original SDK benchmark](../tests/benchmark.js) still uses 100 groups of 32, so a 1 ms timer step changes a launch average by 0.3125 µs per command. It measured 2.8125 and 2.5 µs in a separate alternating run. The [standalone SDK run](../benchmarks/results/macos-arm64-sdk-batch.json) passed the existing [regression limits](../benchmarks/budgets/macos-arm64.json). Counter took 193.3 ms through navigation and installed at 319,007 bytes. The startup goal remains under 150 ms.

The [release Ledger retest](../benchmarks/results/macos-arm64-ledger-batch.json) used 15 launches and five warm builds of Capillary alone. Its initial scalar read took 70 µs, still above the 50 µs goal. Later reads took 52.7 µs. Both query passes run the same Blood scan with the same data. The first pass missed the 150 µs goal at 166.7 µs and the second took 135.4 µs. The earlier 5.0 release run reached 145.8 µs on both passes. The query result varies across runs. Neither serial reads nor these queries use the batch encoding.

On the [Windows Server 2022 runner](../benchmarks/results/windows-x64-sdk-batch.json) all [Windows performance limits](../benchmarks/budgets/windows-x64.json) passed. The median time per command in a group of 32 was 9.95 µs. Hosted runners vary, so use paired measurements on one machine to estimate a speedup.

## Repeat paired tests

On macOS, run these commands from a Git checkout with both revisions available. The [runner](../benchmarks/batch.py) launches each built executable with the same script and a fresh test directory. To reproduce the earlier request encoding comparison, set `before=2698887` and `after=d2718a7` and use 15 pairs.

```sh
mkdir -p build
comparison=$(mktemp -d "$PWD/build/batch.XXXXXX")
before=b41d0c7
after=0b9cf50
for revision in "$before" "$after"; do
  mkdir "$comparison/$revision"
  git archive "$revision" | tar -x -C "$comparison/$revision"
  (cd "$comparison/$revision" && ./capillary smoke templates/basic --script tests/benchmark.js)
done
app=templates/basic/.capillary/smoke/Counter.app/Contents/MacOS/Counter
python3 benchmarks/batch.py "$comparison/$before/$app" "$comparison/$after/$app" --runs 20
python3 benchmarks/batch.py "$comparison/$before/$app" "$comparison/$after/$app" --navigation-only --runs 30
python3 tools/benchmark.py --runs 15 --budget benchmarks/budgets/macos-arm64.json
python3 benchmarks/compare.py --workload ledger --only capillary --runs 15 --builds 5
```

For a single build on any supported desktop, run `./capillary smoke templates/basic --script tests/batch-throughput.js --repeat 16 --report build/batches.json`. Exclude the first launch when comparing medians.

## Capillary 5.0 on Apple Silicon

The tests ran on an Apple M5 with 16 GiB of memory, macOS 27.3 and Blood 0.0.26. The [release comparison](comparison-5.md) covers 15 launches per framework. The SDK and example workloads below exercise different entry points. Treat the targets as goals for this machine.

| Workload | Target | Observed | Result |
| --- | ---: | ---: | --- |
| Million-row filtered sum, including IPC | <150 µs | 145.8 µs | Met |
| Initial serial IPC, Ledger scalar | <50 µs | 70.0 µs | Missed |
| Local signal value read | <1 µs | 0.004 µs | Met |
| Ordinary Counter batch of 32, per command | <2 µs | 3.125 µs | Missed |
| Counter startup through navigation | <150 ms | 193.5 ms | Missed |
| Visible Torrent grid | 60 FPS | 60 FPS | Met |
| CSV index and virtual sample | 10 million rows | 10 million rows | Met |
| Installed compact SDK Counter | <320,000 bytes | 318,437 bytes | Met |

The [ordinary Counter benchmark](../benchmarks/results/macos-arm64-sdk-5.json) returned 84 µs per serial command. Ledger's optimized field read took 70 µs initially and 52.7 µs later. The separate comparison Counter includes a benchmark harness and scalar reads and measured 334,577 installed bytes. The standard SDK Counter meets the size target. The comparison build exceeds it.

[Pulse](../examples/pulse/tests/speed.js) reads the same synchronized string's length one million times and checks the total. The median across [five launches](../benchmarks/results/macos-arm64-signals-5.json) measures a warm local JavaScript loop. It excludes initial synchronization, state changes and rendering. Pulse also verified every reply to 200 groups of 32 ordinary commands after 20 warmups. Its median was 4.219 µs per command.

[Grid measurements](../benchmarks/results/macos-arm64-grid-5.json) used three visible macOS windows in succession. Each run scrolled by three rows per frame after 20 warmups. Over 180 frame intervals per run the 95th percentile was 18 ms, at most 30 rows were in the DOM, and no frame sampled a blank order cell. This measures webview animation callbacks with generated rows. Display compositing and disk-backed workloads can differ.

In a separate [large import test](../examples/torrent/tests/imports.py) Torrent indexed 2,259,999,805 CSV bytes. A single search for a quoted value unique to the final row took 3,999 ms from input to filtered display, including the 230 ms debounce. The synthetic data was freshly written and likely in the system file cache. This time excludes file creation and initial indexing.

```sh
./capillary smoke examples/pulse --script examples/pulse/tests/speed.js --repeat 5 --report build/signals.json
CAP_TEST_FOREGROUND=1 ./capillary smoke examples/torrent --script examples/torrent/tests/scroll.js --repeat 3 --report build/scroll.json
python3 examples/torrent/tests/imports.py --large
```

Keep the grid visible during the scroll test. The large test needs about 2.3 GB of temporary disk space. Omit `--large` to exercise the same workflow with 50,000 rows. See the [startup breakdown](startup.md) for a separate run with phase timings.

## Capillary 5.0 on Windows x64

The [Windows Server 2022 runner](../benchmarks/results/windows-x64-sdk-5.json) measured a 556.6 ms median navigation, 173.7 µs per ordinary serial read, 7.20 µs per batched command and an 811,733-byte installed Counter. It passed the [Windows CI limits](../benchmarks/budgets/windows-x64.json). These hosted-runner numbers describe a different machine and OS from the Mac comparison.

## Capillary 4.1 on Apple Silicon

On an Apple M5 with macOS 27.3 and Blood 0.0.26, the performance-profile ledger measured 448,930 bytes installed. Its median end-to-end million-row sum was 197.9 µs, down from 968.8 µs for the 4.0 fixture. The [three-framework comparison](comparison-4-1.md) includes a second pass with masked sums in all three apps. The 4.1 ledger still missed the 50 µs serial read target. Its initial 1,000-read sample averaged 69 µs per call at the median and a later 3,000-read sample averaged 56 µs.

The [ordinary SDK benchmark](../benchmarks/results/macos-arm64-sdk-4-1.json) passed the [existing limits](../benchmarks/budgets/macos-arm64.json). Counter measured 314,305 bytes installed, 191.9 ms median navigation and 205 ns per C-to-Blood call. The following smoke runs measure the bridge separately from the release-app comparison.

| Read path | Serial µs per call | Explicit batch µs per result |
| --- | ---: | ---: |
| Ordinary Counter command | 83.50 | 2.8125 |
| Generated scalar, same field | 70.50 | 1.875 |

Both rows use [the same script](../tests/benchmark.js) and report medians of ten launches after one excluded launch. Each batch contains 32 identical reads. An ordinary batch executes 32 handlers in one message. On macOS the generated scalar batch delivers 32 results from one authorized read. Only the repeated field case reached the 2 µs target here. The ordinary batch missed it. Individual requests still wait for the whole batch.

### Mixed reads and automatic batching

A [second test](../tests/scalars/tests/throughput.js) compares 32 identical reads to 32 reads cycling through a signed integer, a length, a boolean and an unsigned integer. It checks every value in 200 groups after 20 warmups per case, with one group in flight. Each reader result uses its own promise. See [all scalar samples](../benchmarks/results/macos-arm64-scalars-4-1.json).

| Median µs per result | Same field | Mixed fields |
| --- | ---: | ---: |
| Explicit batch | 2.344 | 3.281 |
| Automatic reader | 2.969 | 2.969 |

The longer test starts directly with batches. The SDK script first runs 1,050 serial reads. The difference between the two same-field results shows why the sub-2 µs figure should be treated as workload-specific.

```sh
python3 tools/benchmark.py --budget benchmarks/budgets/macos-arm64.json
./capillary smoke tests/scalars --script tests/benchmark.js --repeat 11 --report build/scalars.json
./capillary smoke tests/scalars --script tests/scalars/tests/throughput.js --repeat 11 --report build/throughput.json
```

## Capillary 4.1 on Windows x64

The Windows Server 2022 run passed the [Windows budget](../benchmarks/budgets/windows-x64.json). Counter measured 804,689 bytes installed and 374,633 bytes zipped. The [SDK samples](../benchmarks/results/windows-x64-sdk-4-1.json) show 636.8 ms median navigation, 273.35 µs per serial read, 10.766 µs per result in batches of 32 and 472 ns per C-to-Blood call. The hosted Windows machine and physical Mac have different hardware and webviews.

## Capillary 4.0 on Apple Silicon

These runs used an Apple M5, macOS 27.3 and Blood 0.0.26. The [raw SDK samples](../benchmarks/results/macos-arm64-sdk-4.json) passed the existing macOS regression limits. Times vary with the app, platform and workload.

| Workload | Observation | Timing boundary |
| --- | --- | --- |
| Counter | 308,377 bytes installed, 185.65 ms median navigation | Ten instrumented launches after warmup |
| Counter read | 211 ns from C, 85.5 µs via the webview, 3.125 µs per command in a batch of 32 | Separate paths with different overhead |
| [Native Measure](plain.md) | 276,024 bytes installed, 162 ms median, 60.2 MiB RSS | Seven release launches to first visible window, RSS sampled 500 ms later |
| [Ledger](../benchmarks/results/macos-arm64-scale-4.json) | 87 ms generation, 25 ms filter, 44 ms sort, 2 ms next page | Three-run medians with ten million generated rows, bridge and DOM included, paint excluded |
| [Search](search.md) | 0.009–2.658 ms p95 across four queries | One million indexed records, 20 highlighted hits, in-process |
| [Scene](scene.md) | 4.10–4.45 ms per synchronized draw | 10,000 nodes and 50,000 edges in WebGL2, excluding display presentation |
| [Endurance](../benchmarks/results/macos-arm64-endurance-4.json) | 4,750 control cycles and 152,000 validated reads | Two minutes, 32 simultaneous reads per cycle |

The [matched comparison](comparison-4.md) uses three separate release builds with the same million-row scan. Capillary had the smallest installed app and lowest median combined memory use. Electron led serial IPC. Tauri led the filtered sum.

The native form exceeded our 250 KB, 50 ms and 15 MiB targets. The serial and batch costs exceeded 40 µs and 2 µs respectively. The matched ledger app’s median warm build took 272 ms against a 200 ms goal. Scene’s synchronized draw fits within 8.33 ms here. Sustained 120 Hz presentation still requires a display measurement.

```sh
./capillary smoke examples/ledger --script examples/ledger/tests/scale.js --timeout 120 --repeat 3
./capillary smoke tests/hybrid --script tests/hybrid/tests/stability.js --timeout 205
python3 tests/search_benchmark.py
python3 tests/trace_benchmark.py --gib 10
```

The [Trace workload](trace.md) scanned a 10 GiB sparse file in 3.85 seconds with a peak host RSS of 78.5 MiB. This excludes the webview processes. Sparse files exercise large offsets and bounded memory without measuring physical disk throughput.

## Capillary 4.0 on Windows x64

The Windows release run on a hosted Windows Server 2022 machine passed the [existing budget](../benchmarks/budgets/windows-x64.json). Counter measured 834,697 bytes installed and 392,622 bytes zipped. Across ten measured launches, median navigation was 630.14 ms. The renderer read took 270 µs serially and 10.56 µs per read in batches of 32. A C-to-Blood call took 474 ns. The [raw samples](../benchmarks/results/windows-x64-sdk-4.json) include the tool versions. Compare these to other hosted Windows measurements on similar hardware.

## Capillary 3.0 on Apple Silicon

On an Apple M5 with macOS 27.3, Blood 0.0.26 and Apple Clang 21, the ten measured Counter launches after warmup returned the following results. The [matched release comparison](comparison.md) uses a separate, smaller Counter fixture and an external process timer.

| Measurement | Result | Stretch goal |
| --- | --- | --- |
| Installed Counter | 308,084 bytes, 145,100 zipped | Under 250,000 bytes |
| Navigation | 187.5 ms median, 184.3–198.3 ms | Under 120 ms |
| Serial IPC | 85.5 µs median, 83–91 µs | Under 40 µs |
| Batched IPC | 2.97 µs per read, 32 reads per request | Throughput measure |
| C to Blood | 200 ns median | Boundary only |
| Accepted JS edit | 18.7 ms median over five saves | Under 25 ms |
| Linked CSS edit | 15.6 ms median over five saves | Under 25 ms |
| Warm local build of the comparison fixture | 253.3 ms median over five builds | Under 300 ms |
| Idle host footprint of the comparison fixture | 29.5 MiB median, 100.7 MiB including helpers | Under 50 MiB for the host |

Batched timing uses 100 successive requests after one warmup batch, dividing elapsed time by 3,200 verified responses. Individual commands wait for the entire request to complete. Edit results are from `python3 tests/dev.py`. Warm build and footprint figures use [the final release fixture](../benchmarks/results/macos-arm64-final.json).

Run a repeatable regression check with the following command.

```sh
python3 tools/benchmark.py --budget benchmarks/budgets/macos-arm64.json
```

A budget is a JSON object of positive limits. Choose any of `readyMs`, `roundTripUs`, `batchCommandUs`, `nativeNs` and `installedBytes`. The last checks Counter's installed size. The others check medians. The runner saves raw samples before exiting with a failure if any limit is exceeded. Calibrate limits per machine. The supplied limits allow measurement variation around the current implementation. Stretch goals track work that remains.

On macOS local builds, an unchanged pure Blood project can reuse a static archive, header and declaration set from the private object cache. This requires a distribution toolchain and matching source, compiler and build settings. The app is always relinked and its actual declarations checked. Packaging, signed releases, live edits and apps with custom FFI compile separately. Set `CAPILLARY_NO_CACHE=1` for a fresh bridge and native objects. The Mac host starts visible WebKit views during launch and creates its network and process queue on demand.

## Capillary 2.0 on Apple Silicon

Ten Counter launches after warmup on an Apple M5 running macOS 27.3 with Apple Clang 21 and Blood 0.0.26 gave these results. The native call median was 197 ns. The edit samples use five file saves per type from `python3 tests/dev.py`, timed until the development webview logged the change. Edit latency excludes any external bundler.

| Measure | Local result | Goal |
| --- | ---: | ---: |
| Counter installed | 289,701 bytes | Below 300,000 bytes |
| Navigation | 192.4 ms median, 191.5–199.3 ms | Below 150 ms |
| Serial renderer round trip | 89 µs median, 85–94 µs | Below 50 µs |
| Accepted JavaScript edit | 30.6 ms median, 34.2 ms max | Below 100 ms |
| Linked CSS edit | 30.8 ms median, 34.9 ms max | Below 100 ms |

The size and edit goals passed locally. Navigation and serial IPC remain above target. One [two-minute hybrid workload](roadmap-2.md#release-checks) peaked at 101.69 MiB of native host memory. Use the OS profiler to include separate WebKit processes.

In separate two-minute runs of the same workload, the macOS host completed 5,221 native input cycles and 167,072 renderer reads. The Linux arm64 container completed 13,268 input cycles and 424,576 reads. Each cycle waited for a rendered event before checking a batch of 32 replies. Timer throttling, focus and virtual display behavior affect cycle counts. Use the workload to check ordering and stability. Use the serial benchmark above to measure latency.

| Template | Installed bytes | ZIP bytes |
| --- | ---: | ---: |
| Counter | 289,701 | 138,142 |
| Notes with SQLite | 318,503 | 150,138 |
| Pace | 309,021 | 141,016 |
| Ink | 934,112 | 725,937 |

## Incremental builds

The CLI preserves identical staged sources so Blood can reuse work. Clang compiles changed native files in parallel. Cached objects include the compiler identity, flags, source, generated header and include dependencies. Capillary checks object digests before reuse and always relinks the application. Universal and Sparkle-enabled Mac builds use the direct compiler path. Windows reuses the MSVC host separately.

Run `time ./capillary build templates/basic` twice on macOS or Linux to measure a warm build. Two consecutive warm Counter builds on this Mac took 545 ms and 463 ms. Use `CAPILLARY_NO_CACHE=1` to bypass native object caches while retaining Blood's own compiler store. On macOS the Clang cache lives in `~/Library/Caches/Capillary/objects-v1`, on Linux under `$XDG_CACHE_HOME/Capillary/objects-v1` (default `~/.cache`). Clear that directory with builds stopped. Never share writable build caches with untrusted users.

## Capillary 1.0 on Apple Silicon

Ten measured Counter launches after warmup on an Apple M5 with macOS 27.3, Apple Clang 21 and Blood 0.0.26 gave a median navigation time of 188 ms (182–205 ms). The median renderer round trip was 89.5 µs and the native call took 193 ns. These are local measurements. Use the [profile command](diagnostics.md) for budgets on your hardware.

| Template | Installed bytes | ZIP bytes |
| --- | ---: | ---: |
| Counter | 338,645 | 153,356 |
| Notes with SQLite | 367,431 | 165,854 |
| Pace | 341,517 | 157,827 |
| Ink | 982,944 | 745,876 |

## Measured baselines

The macOS and Linux samples use Capillary 0.1.0. The Windows samples use Capillary 0.2.0. All measurements used Blood 0.0.26, size optimization and ten samples per host. One initial webview launch was recorded separately and excluded. Values are medians. The range in parentheses covers all measured launches or batches.

| Environment | Navigation | Renderer round trip | Native call |
| --- | ---: | ---: | ---: |
| Apple M5, macOS 27.3 arm64, Apple Clang 21 | 207 ms (191–243) | 96 µs (91–110) | 197 ns (194–199) |
| Ubuntu 24.04 arm64, Clang 18, WebKitGTK 2.52.6 in Docker with Xvfb | 633 ms (610–639) | 73 µs (56–84) | 291 ns (222–509) |
| Windows Server 2022 x64, WebView2 131.0.2903.86, GitHub Actions | 630 ms (604–704) | 269 µs (264–275) | 423 ns (420–619) |

The Linux container used a virtual display without accelerated graphics. The Windows figures come from a hosted runner with a warm WebView2 profile. The initial launch on a new machine may take several seconds. Compare results from the same environment. Caches, system load, GPU availability and webview updates affect timings. These samples are a starting point for tracking regressions.

| Release | Executable bytes | Installed bytes | Archive bytes |
| --- | ---: | ---: | ---: |
| Counter on macOS | 323,312 | 334,439 | 151,358 |
| Pace on macOS | 323,312 | 337,311 | 155,810 |
| Ink on macOS | 389,264 | 978,722 | 743,612 |
| Counter on Linux | 331,776 | 338,788 | 144,333 |
| Pace on Linux | 331,776 | 341,672 | 148,851 |
| Ink on Linux | 397,312 | 600,093 | 361,473 |
| Counter on Windows | 566,272 | 799,149 | 378,110 |
| Pace on Windows | 566,272 | 809,713 | 382,662 |
| Ink on Windows | 626,688 | 975,478 | 503,866 |

Ink includes a multi-resolution Mac or Windows icon, or a Linux PNG. The Windows executable column covers the host and static WebView2 loader. Installed and archive sizes also include the Blood DLL and third-party notices. They exclude the shared WebView2 and Visual C++ runtimes. For app-specific measurements use `capillary smoke --repeat 10 --report build/runs.json` with a test script that waits for your first usable UI state. Keep payloads small, group related reads and use events for changes. A long-running Blood command occupies the app’s single worker until it returns.

## Windows 3.0 check

The [Windows workflow](../.github/workflows/windows.yml) runs the same script with [Windows x64 limits](../benchmarks/budgets/windows-x64.json). The integration run on Windows Server 2022 recorded medians of 636 ms navigation, 274 µs serial IPC and 10.75 µs per read in batches of 32. Counter measured 832,900 bytes installed. The [Windows samples](../benchmarks/results/windows-x64-sdk.json) and [Mac samples](../benchmarks/results/macos-arm64-sdk.json) include compiler versions. Hosted runners and physical development machines have different workloads and hardware.
