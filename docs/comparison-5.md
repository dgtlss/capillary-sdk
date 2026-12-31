# Capillary 5.0, Electron and Tauri on Apple Silicon

On 31 December 2026, these release builds ran on an Apple M5 with 16 GiB of memory and macOS 27.3 (26C5056a), using Capillary 5.0.0 with Blood 0.0.26, Electron 45.8.3 and Tauri 2.13.1. Each app had 15 measured launches and five unchanged builds per workload. Installed bytes come from one final bundle. Values in parentheses are observed ranges across samples.

## One million transactions

| Median (min–max) | Capillary | Electron | Tauri |
| --- | ---: | ---: | ---: |
| Installed bytes | 702,743 | 262,834,558 | 6,445,722 |
| First reply (ms) | 280 (229–328) | 322 (305–346) | 333 (259–370) |
| Host and helpers (MiB) | 76.3 (74.9–77.0) | 102.1 (100.7–102.4) | 85.2 (84.2–87.9) |
| First sum (µs) | 145.8 (135.4–187.5) | 1,134.4 (1,107.3–1,251.0) | 604.2 (593.8–645.8) |
| All masked (µs) | 145.8 (125.0–166.7) | 1,236.5 (1,211.5–1,268.8) | 406.2 (395.8–427.1) |
| Initial serial IPC (µs) | 70.0 (68.0–79.0) | 55.8 (53.6–59.5) | 145.0 (143.0–153.0) |
| Later serial IPC (µs) | 52.7 (49.3–62.7) | 52.7 (51.5–55.1) | 134.0 (124.3–137.0) |
| Warm build (ms) | 341.9 (321.7–378.0) | 1,277.5 (1,176.4–1,291.1) | 479.3 (475.9–923.0) |

[Raw ledger samples](../benchmarks/results/macos-arm64-ledger-5-release.json)

Each sum scans a million rows. In the first pass, the [Capillary dataset engine](dataset.md) multiplies each amount by zero or one based on the filter. Electron and Tauri run their original conditional loops from [4.0](comparison-4.md). The second pass uses a zero-or-one mask in all three apps. Blood uses up to four threads in both passes. JavaScript and Rust scan on one thread. Blood repeats the same scan, while JavaScript and Rust switch implementations. The second pass always runs later, so its timing can also reflect warmup. These are end-to-end measurements of specific apps. They do not establish an intrinsic speed difference between languages.

## Desktop counter

| Median (min–max) | Capillary | Electron | Tauri |
| --- | ---: | ---: | ---: |
| Installed bytes | 334,577 | 262,832,288 | 6,462,554 |
| First reply (ms) | 288 (242–317) | 285 (267–309) | 326 (250–350) |
| Host and helpers (MiB) | 62.4 (61.5–99.3) | 87.4 (86.5–88.3) | 76.0 (73.4–78.0) |
| Initial serial IPC (µs) | 70.0 (67.0–80.0) | 60.3 (43.6–78.5) | 146.0 (141.0–158.0) |
| Later serial IPC (µs) | 55.7 (49.0–59.3) | 53.8 (49.4–60.6) | 135.0 (126.3–141.7) |
| Warm build (ms) | 347.4 (278.4–527.2) | 1,105.5 (1,060.4–1,169.9) | 459.1 (456.4–738.8) |

[Raw counter samples](../benchmarks/results/macos-arm64-counter-5-release.json)

The first set of reads checks zero. The page then increments the value, verifies the response and checks that every later read returns one. This isolates messaging from ledger setup.

## Build and IPC choices

The Capillary ledger uses the performance profile and Counter uses compact. Both opt into [generated scalar reads](roadmap-4-1.md) for the row count or counter. Each timed serial read makes a separate host request. No renderer snapshot or batch supplies those results. Electron uses an isolated preload and IPC handler. Tauri uses commands backed by managed state. The Capillary sum and increment run through ordinary handlers.

## How the ledger works

The [Blood handler](../benchmarks/ledger/capillary/src/main.blood), [Electron main process](../benchmarks/ledger/electron/main.js) and [Rust commands](../benchmarks/ledger/tauri/src-tauri/src/main.rs) each populate three contiguous columns of unsigned 32-bit integers at startup. The 12,000,000 bytes of column data stay in the host. Blood and Rust use preallocated vectors. Electron uses `Uint32Array` and a [sandboxed preload](../benchmarks/ledger/electron/preload.js).

Starting at 42, advance the seed with `seed = seed * 48271 % 2147483647` three times per row. The successive values give `category = seed % 16`, `day = seed % 365` and `cents = seed % 1000000 + 1`. All products and totals fit exactly in JavaScript numbers. Blood and Rust accumulate in unsigned 64-bit integers.

Each request scans all rows once, adding cents where `category == requestedCategory` and `first <= day < end`. This measures ordinary application code through each framework's command path. It excludes indexes, cached answers, database access and rendering a large result set.

The [Python runner](../benchmarks/compare.py) computes expected answers separately by aggregating the rows into category and day buckets. It includes only the test cases and expected totals in the [shared page](../benchmarks/ledger/web/main.js). Every reply must match exactly. Four untimed checks cover the whole year, each endpoint and an empty range. For example, category 0 over the whole year totals 30,923,872,492 cents.

## How to read the measurements

- **Serial IPC** averages 1,000 awaited reads after 50 warmups. The later sample averages a separate 3,000 verified reads after both query passes or the counter increment. The ledger host returns the length of the category column.
- **Each query pass** averages 96 awaited requests cycling through eight category and date combinations after the boundary checks and 24 warmups. All timings inside the page use the renderer's `performance.now()` clock with one outstanding request. Query time includes the bridge, scan, reply and correctness check. It cannot isolate compiler speed or predict input responsiveness during a long handler.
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

The first run can download pinned dependencies and take several minutes. The reported runs reused npm, Electron and Cargo downloads with `npm_config_offline=true` and `CARGO_NET_OFFLINE=true`. Each comparison created fresh temporary projects, Cargo targets and an Electron profile. After one excluded launch per app, the runner rotated the order so every app ran first, second and last five times. During the counter run some Torrent smoke checks ran on the same Mac. Timing ranges include any resulting contention. A separate excluded build populated each tool's build cache.

## Share the results

The [report generator](../benchmarks/share.py) uses macOS system fonts, Python ReportLab and Poppler’s `pdftoppm`. Run `python3 benchmarks/share.py` to render the checked-in samples. For a fresh comparison, pass the two outputs from the commands above.

```sh
python3 benchmarks/share.py --ledger build/comparison-ledger-all.json --counter build/comparison-counter-background-all.json
```

Find the two 2000 × 2500 PNG images, a three-page PDF with observed ranges, summary CSV and original JSON files under `build/benchmarks-share/`. The ZIP includes these files and a short caption. Share the hardware and versions with the results. These measurements cover specific release apps on one machine.
