# Capillary 4.0, Electron and Tauri on Apple Silicon

This is the historical 4.0 comparison. Use revision `05eb1e3` for the original sources and report generator. See the [4.1 performance guide](roadmap-4-1.md) for the newer implementation.

We built two apps in each framework. The ledger keeps a million transactions in memory. The counter reads and increments a single number. Each framework runs the same local web page for a given workload in a 480 × 360 window and returns results through its normal command bridge.

The Mac has an Apple M5, 16 GiB of memory and macOS 27.3 (26C5056a). These 31 December 2026 runs used Capillary 4.0.0 with Blood 0.0.26, Electron 45.8.3 and Tauri 2.13.1. Values show medians with observed ranges in parentheses. Each app had 15 measured launches and five unchanged builds per workload. The installed size comes from one final bundle.

## One million transactions

Capillary delivered the first valid reply in 277 ms at the median. The installed app was 308,560 bytes. Tauri led the full scan at 594 µs per filtered sum. Electron led individual row-count reads at 54 µs. The filtered sum includes sending the request, scanning one million rows in the host, returning the total and checking the answer.

| Measure | Capillary (Blood) | Electron (JavaScript) | Tauri (Rust) |
| --- | ---: | ---: | ---: |
| First reply (ms) | 277 (232–285) | 301 (290–397) | 314 (242–327) |
| Host and helpers (MiB) | 73.5 (72.8–110.6) | 94.9 (94.3–95.4) | 82.9 (82.0–124.4) |
| Host alone (MiB) | 39.6 (39.1–45.1) | 53.3 (53.1–53.7) | 40.8 (40.4–46.4) |
| Filtered sum (µs/query) | 968.8 (947.9–1,000.0) | 1,110.4 (1,049.0–1,172.9) | 593.8 (583.3–625.0) |
| Serial IPC (µs/read) | 87.0 (84.0–93.0) | 54.3 (51.4–56.8) | 143.0 (139.0–155.0) |
| Warm build (ms) | 271.5 (270.7–343.4) | 1,396.7 (1,066.0–2,315.4) | 496.9 (488.0–789.6) |
| Installed bytes | 308,560 | 262,833,485 | 6,445,674 |

Capillary’s median combined memory was 22.5% below Electron and 11.3% below Tauri. WebKit GPU allocations varied between launches. Capillary and Tauri both recorded individual samples above Electron’s maximum. Compare the [individual ledger samples](../benchmarks/results/macos-arm64-ledger-4-release.json) before drawing conclusions about memory.

## Desktop counter

The renderer reads a number from the host, verifies it starts at zero, times 1,000 serial reads and checks that incrementing it changes the next read to one. This isolates a small command from the cost of preparing the ledger. See the [counter samples](../benchmarks/results/macos-arm64-counter-4-release.json).

| Measure | Capillary (Blood) | Electron (JavaScript) | Tauri (Rust) |
| --- | ---: | ---: | ---: |
| First reply (ms) | 265 (227–290) | 268 (253–295) | 306 (230–334) |
| Host and helpers (MiB) | 99.6 (64.7–100.3) | 80.1 (79.7–102.5) | 108.3 (73.0–111.2) |
| Host alone (MiB) | 28.5 (28.2–28.8) | 40.5 (40.4–40.6) | 29.6 (29.0–29.9) |
| Serial IPC (µs/read) | 85.0 (83.0–91.0) | 57.2 (51.5–65.1) | 142.0 (140.0–148.0) |
| Warm build (ms) | 268.0 (241.1–335.7) | 1,087.3 (1,059.4–1,134.6) | 482.4 (470.7–789.8) |
| Installed bytes | 307,554 | 262,832,022 | 6,462,554 |

The counter's median first replies for Capillary and Electron were just 3 ms apart, with overlapping ranges. Electron had the lowest median combined memory here. The ranking changed from the ledger, so measure your own app before estimating RAM requirements.

Both runs used macOS Launch Services and requested background windows. The [3.0 counter comparison](comparison.md) started executables directly. Its launch timer has a different starting point. The [earlier development ledger run](../benchmarks/results/macos-arm64-ledger-4.json) used nine launches per app and remains available separately.

## How the ledger works

The [Blood handler](../benchmarks/ledger/capillary/src/main.blood), [Electron main process](../benchmarks/ledger/electron/main.js) and [Rust commands](../benchmarks/ledger/tauri/src-tauri/src/main.rs) each populate three contiguous columns of unsigned 32-bit integers at startup. The 12,000,000 bytes of column data stay in the host. Blood and Rust use preallocated vectors. Electron uses `Uint32Array` and a [sandboxed preload](../benchmarks/ledger/electron/preload.js).

Starting at 42, advance the seed with `seed = seed * 48271 % 2147483647` three times per row. The successive values give `category = seed % 16`, `day = seed % 365` and `cents = seed % 1000000 + 1`. All products and totals fit exactly in JavaScript numbers. Blood and Rust accumulate in unsigned 64-bit integers.

Each request scans all rows once, adding cents where `category == requestedCategory` and `first <= day < end`. This measures ordinary application code through each framework's command path. It excludes indexes, cached answers, parallel workers, database access, the Capillary engine and rendering a large result set.

The [Python runner](../benchmarks/compare.py) computes expected answers separately by aggregating the rows into category and day buckets. It includes only the test cases and expected totals in the [shared page](../benchmarks/ledger/web/main.js). Every reply must match exactly. Four untimed checks cover the whole year, each endpoint and an empty range. For example, category 0 over the whole year totals 30,923,872,492 cents.

## How to read the measurements

- **Serial IPC** averages 1,000 awaited reads of the row count after 50 warmups. The host returns the length of the category column.
- **Query** averages 96 awaited requests cycling through eight category and date combinations after the boundary checks and 24 warmups. Both batches use the renderer's `performance.now()` clock with one outstanding request. Query time includes the bridge, scan, reply and correctness check. It cannot isolate compiler speed or predict input responsiveness during a long handler.
- **Memory** samples [macOS physical footprint](../benchmarks/footprint.c) one second after the final report. Each combined value sums the host and its helpers before taking medians. Electron includes descendants and requires a renderer. For WebKit the runner requires exactly one new WebContent, GPU and Networking process and verifies that all exit with the host. Ambiguous sets trigger a full relaunch, up to three retries. The snapshot can vary with visibility and GPU allocations. It measures neither peak usage nor incremental system RAM.
- **First reply** runs from just before `open -g -n` until the renderer checks the first row count, using the system clock in milliseconds. It includes Launch Services, row generation and page load. For the counter the first reply verifies a zero count and there is no row generation. Neither timer waits for the first paint.
- **Warm builds** time unchanged inputs through a completed release app after one excluded build per tool. Capillary rebuilds the bundle with its local cache. Electron Packager repackages cached Chromium and Node. Tauri uses an optimized, stripped Cargo build and rebundles. These tools reuse different amounts of work. Setup, installers and notarization are excluded.
- **Installed bytes** sum regular files in each arm64 bundle, skipping symlinks. Capillary and Tauri rely on system WebKit. Shared OS libraries and filesystem allocation overhead are excluded.

## Reproduce the run

Use a logged-in Apple Silicon Mac, Xcode Command Line Tools, Python 3.9+, Blood 0.0.26, Node 22.12+ with npm and recent stable Rust with Cargo. Run the commands separately from the repository root. Leave the windows alone while sampling.

```sh
python3 benchmarks/test_compare.py
export BLOOD="$HOME/.blood/bin/blood"
cache="$HOME/Library/Caches/capillary-comparison"
python3 benchmarks/compare.py --workload ledger --runs 15 --builds 5 --cache-dir "$cache"
python3 benchmarks/compare.py --workload counter-background --runs 15 --builds 5 --cache-dir "$cache"
```

The first run can download pinned dependencies and take several minutes. The reported runs reused npm, Electron and Cargo downloads with `npm_config_offline=true` and `CARGO_NET_OFFLINE=true`. Each comparison created fresh temporary projects, Cargo targets and an Electron profile. After one excluded launch per app, the runner rotated the order so every app ran first, second and last five times. A separate excluded build populated each tool's build cache.

## Share the results

The [report generator](../benchmarks/share.py) uses macOS system fonts, Python ReportLab and Poppler’s `pdftoppm`. Run `python3 benchmarks/share.py` to render the checked-in samples. For a fresh comparison, pass the two outputs from the commands above.

```sh
python3 benchmarks/share.py --ledger build/comparison-ledger-all.json --counter build/comparison-counter-background-all.json
```

Find the two 2000 × 2500 PNG images, a three-page PDF with observed ranges, summary CSV and original JSON files under `build/benchmarks-share/`. The ZIP includes these files and a short caption. Share the hardware and versions with the results. These measurements cover specific release apps on one machine.
