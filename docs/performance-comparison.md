# Capillary, Electron and Tauri performance

The [Ledger comparison](../benchmarks/compare.py) builds release apps on the same Apple Silicon Mac. The three apps load the same page, generate one million transactions from seed 42 and verify every reply against totals computed independently in Python. This measures these implementations on the recorded machine. The Blood scan can use up to four threads. JavaScript and Rust scan on one thread.

## Capillary 1.2.0 on Apple M5

On 31 December 2026, we ran Capillary 1.2.0 with Blood 0.0.26, Electron 45.8.3 and Tauri 2.13.1 on a 16 GiB Mac running macOS 27.3. The table shows medians with observed ranges. Installed size is a single measurement.

| Measurement | Capillary | Electron | Tauri |
| --- | ---: | ---: | ---: |
| Installed bytes | 720,402 | 262,834,558 | 6,445,722 |
| Host and helpers (MiB) | 76.7 (74.6–85.2) | 102.1 (100.6–110.1) | 85.9 (83.4–118.5) |
| First reply (ms) | 320 (252–369) | 359 (326–421) | 373 (290–396) |
| Initial serial IPC (µs) | 76.0 (69.0–99.0) | 56.1 (47.2–60.7) | 154.0 (141.0–175.0) |
| Later serial IPC (µs) | 60.7 (56.0–70.7) | 52.6 (44.1–56.7) | 126.7 (119.7–156.0) |
| Masked sum (µs) | 166.7 (156.2–177.1) | 1,317.7 (1,233.3–1,461.5) | 437.5 (395.8–520.8) |
| CPU time (ms) | 920 (710–1,073) | 1,146 (1,058–1,262) | 1,320 (1,066–1,510) |
| Estimated energy (J) | 2.68 (2.03–2.79) | 4.14 (3.74–4.37) | 5.01 (4.38–5.41) |
| Warm build (ms) | 292.5 (282.5–326.0) | 1,241.4 (1,192.5–1,299.6) | 475.3 (466.9–857.9) |

Capillary had the smallest bundle and the lowest median time to first reply, masked sum, CPU time and estimated energy. Electron returned serial reads fastest in both phases. The Mac ran on AC power with the battery at 100% at both observations.

The [raw comparison](../benchmarks/results/macos-arm64-ledger-sdk-1.2.0.json) contains 15 measured launches per app. The runner repeated one Tauri launch after ambiguous WebKit helper attribution. The [separate SDK run](../benchmarks/results/macos-arm64-sdk-1.2.0.json) passed the local Mac budget. Ledger does not install optional plugins. See the [plugin size report](plugin-build.md#reloads-and-size-reports) for measuring your own app.

## Reproduce the run

Use a logged-in Apple Silicon Mac with Xcode Command Line Tools, Python 3.9+, Blood 0.0.26, Node 22.12+ with npm, and stable Rust with Cargo. Keep the screen awake and avoid launching other webviews. Allow several minutes, network access and a few GiB of temporary disk. Run from the SDK root.

```sh
python3 -m unittest discover -s benchmarks -p 'test_compare*.py'
python3 benchmarks/sources.py
python3 benchmarks/compare.py --workload ledger --runs 15 --builds 5 \
  --cache-dir "$HOME/Library/Caches/capillary-comparison" \
  --output build/performance/ledger.json
python3 benchmarks/check_ledger.py build/performance/ledger.json
python3 tools/benchmark.py --budget benchmarks/budgets/macos-arm64-hosted.json \
  --output build/performance/sdk.json
```

The cache is optional. It holds Cargo, npm and Electron downloads. Each run uses new build targets and profiles. The SDK check measures navigation, batch and serial reads, native calls and installed Counter size separately. See [SDK timing boundaries](performance.md#what-each-number-means).

## Download the matching apps

The latest passing automated run provides [Capillary source](https://raw.githubusercontent.com/dgtlss/capillary-sdk/performance/latest/capillary-ledger.zip), [Electron source](https://raw.githubusercontent.com/dgtlss/capillary-sdk/performance/latest/electron-ledger.zip) and [Tauri source](https://raw.githubusercontent.com/dgtlss/capillary-sdk/performance/latest/tauri-ledger.zip). Extract a ZIP and follow its README on a Mac. Each includes the generated queries, expected answers, shared page and framework-specific build inputs. The bundles retain the benchmark name `Counter.app` and open a Ledger window. Dependencies are fetched during the build. The ZIPs contain no compiled applications or third-party runtimes.

To inspect the exact projects for a specific SDK revision, run [the exporter](../benchmarks/sources.py) at that revision. It writes the same three ZIPs under `build/performance/` without installing any dependencies.

## Measurement boundaries

Each framework gets one excluded initial build, five timed unchanged builds, one excluded launch and 15 measured launches. Launch order rotates so each framework goes first five times. The harness requests background windows via macOS Launch Services. Its [renderer](../benchmarks/ledger/web/main.js) times serial operations with one request in flight.

| JSON field | Measurement |
| --- | --- |
| `installedBytes` | Sum of regular files in the final bundle. Excludes symlinks, shared system libraries and external webviews. |
| `warmBuildMs` | Unchanged local release build and bundling time. Each tool can reuse different work. |
| `readyMs` | Start of the launch command to the first verified row count, including data generation. First paint may occur later. |
| `roundTripUs`, `sustainedUs` | Average microseconds per serial read for 1,000 reads after 50 warmups, then 3,000 reads after both query passes. |
| `queryUs`, `maskedUs` | Average microseconds per filtered sum including IPC, scan and verification. Both passes check boundaries, warm up 24 times and time 96 requests. The second pass uses masks in all three hosts. |
| `hostBytes`, `totalBytes` | Physical footprint of the host alone and with its live helpers, sampled one second after the report. Peak and incremental system memory can differ. |
| `cpuMs` | Cumulative user and kernel CPU time of those processes through that same snapshot, converted from Mach ticks. Parallel threads can accumulate more CPU time than wall time. |
| `energyJ` | macOS process energy estimate from `proc_pid_rusage` V6 `ri_energy_nj`, summed in joules over the same processes. |

The [snapshot helper](../benchmarks/footprint.c) counts each process once. Electron includes descendants and requires a renderer. For WebKit, exactly one new WebContent, GPU and Networking process must appear. A virtual Apple Silicon Mac running without any WebKit GPU service must have exactly one new WebContent and Networking pair. When a GPU service is present it must be new and is included. The runner checks that the helpers disappear after closing the host. It retries ambiguous attribution up to three times, records discarded launches and keeps slow samples. Short-lived processes that exit before sampling and work in other services are outside the totals.

Energy is **unavailable** when the SDK or kernel lacks the counter or any sampled process reports zero. Such samples contain `null`. A framework's energy summary is also `null` if any measured launch lacks a value. The runner falls back to V0 for CPU and footprint. These estimates exclude system-wide costs such as display power. They cannot predict battery life.

The optional `power.start` and `power.end` observations come from `pmset -g batt` before and after the interleaved measured launches. They contain the power source and whole-machine battery percentage, each nullable. No per-app battery discharge is inferred. A plugged-in laptop can report 100% throughout the run while consuming power.

## Public data and release checks

Read the latest passing [Ledger JSON](https://raw.githubusercontent.com/dgtlss/capillary-sdk/performance/latest/ledger.json) and [SDK JSON](https://raw.githubusercontent.com/dgtlss/capillary-sdk/performance/latest/sdk.json). A website can fall back to the [1.1.0 snapshot](../benchmarks/results/macos-arm64-ledger-sdk-1.1.0.json) if the feed is unavailable. Display the run date, hardware and versions with each comparison.

Ledger schema version 1 uses `results.capillary`, `results.electron` and `results.tauri`. Each has `warmup`, `samples`, `warmBuildMs`, `installedBytes` and `summary`. Each summarized metric has `median`, `min` and `max`, except for the single numeric installed size and nullable energy described above. Top-level fields include `date`, `macOS`, `build`, `architecture`, `cpu`, `memoryBytes`, `power`, `versions` and `commit` (null outside Actions).

The [performance workflow](https://github.com/dgtlss/capillary-sdk/blob/main/.github/workflows/performance.yml) runs Mondays at 05:17 UTC, on release publication and on manual dispatch. The release event runs after publication. To require a passing check before publishing, call the reusable workflow from a release job and make publication depend on it. Releases created with the default Actions token may suppress downstream events.

The [Ledger validator](../benchmarks/check_ledger.py) checks sample counts, resource totals and summaries for all three apps, then applies the [Ledger budget](../benchmarks/budgets/macos-arm64-ledger.json) only to Capillary. The [hosted SDK budget](../benchmarks/budgets/macos-arm64-hosted.json) allows more timing variation than the [local Mac limits](../benchmarks/budgets/macos-arm64.json). The [hosted Ledger budget](../benchmarks/budgets/macos-arm64-ledger-hosted.json) similarly accounts for software rendering. In the [macOS 15 runner comparison](https://github.com/dgtlss/capillary-sdk/actions/runs/52999161901), the SDK 1.0 and 1.1 counter bundles were both 339,328 bytes, and the five-launch medians were 1,646 and 1,674 ms. Keep virtual runner measurements separate from the physical Mac release snapshot. These initial ceilings catch large regressions. Calibrate tighter budgets on consistent hardware. Review energy separately because support varies.

Failed checks preserve available measurements as Actions artifacts for 30 days. Only passing scheduled runs, stable releases and manual runs of the default branch update `performance/latest` in the public repository. Both reports and all three source ZIPs move together in one commit. Branch history retains previous published comparisons. Checked-in versioned samples remain unchanged.
