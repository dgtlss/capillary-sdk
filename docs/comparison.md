# Capillary, Tauri and Electron on Apple Silicon

For current release measurements, see the [Capillary 4.0 counter and million-row comparison](comparison-4.md).

Three release apps ran the same counter on an Apple M5 with 16 GiB of memory and macOS 27.3 (26C5056a) on 31 December 2026. This run used a Capillary 3.0.0 development checkout with Blood 0.0.26, Tauri 2.13.1 and Electron 45.8.3.

The table shows medians across ten launches per app after one warmup, with the observed range in parentheses. Warm builds use three repeats. Installed size is a single measurement of the final bundle. See the [individual samples and toolchain versions](../benchmarks/results/macos-arm64.json).

| Measure | Capillary | Tauri | Electron |
| --- | ---: | ---: | ---: |
| First reply (ms) | 236.5 (221–241) | 283.5 (232–294) | 230.5 (223–245) |
| Serial IPC (µs per read) | 91.5 (85–96) | 151.5 (149–155) | 36.55 (35.6–38.4) |
| Host and helpers (MiB) | 100.9 (66.4–103.9) | 96.4 (78.3–113.9) | 164.3 (102.6–167.1) |
| Host alone (MiB) | 29.8 (26.1–30) | 31.6 (30.9–31.8) | 43.2 (43–43.3) |
| Installed bytes | 307,245 | 6,445,850 | 262,831,897 |
| Warm build (ms) | 453.4 (389.8–576.8) | 472.1 (459.1–519.5) | 1,205.2 (1,116.2–1,296.9) |

Capillary produced the smallest bundle. Electron had the fastest serial reads and its first reply arrived 6 ms earlier than Capillary’s at the median. Their launch ranges overlapped. Tauri had the lowest median combined footprint, though variation in GPU helper memory was larger than the gap between the two WebKit apps. These observations cover one small counter on one Mac.

The reported run reused temporary dependency caches and Cargo build artifacts, then built each app once before timing. Earlier trials exposed interference from other WebKit launches. The complete run above took place after the concurrent desktop checks finished, with no retries in any of the 33 launches.

Capillary added caching of the compiled Blood bridge after that run. A [separate Capillary check](../benchmarks/results/macos-arm64-bridge-cache.json) with the cache enabled measured three unchanged builds at a median of 343.2 ms (341–412.7 ms). The bundle remained 307,245 bytes. The table keeps all three frameworks from the same run.

## Run the comparison

Use an Apple Silicon Mac with a logged-in desktop, Xcode Command Line Tools, Python 3.9+, Blood 0.0.26, Node 22.12+ with npm and a recent stable Rust toolchain with Cargo. Run from the Git checkout. The apps open windows and take focus. Leave them in the foreground, avoid other builds and wait for the script to close each window.

```sh
python3 benchmarks/compare.py
python3 benchmarks/compare.py --only capillary --runs 10 --builds 3
python3 benchmarks/test_compare.py
```

The [runner](../benchmarks/compare.py) copies the projects into a temporary directory. It runs `npm ci` against the [npm lockfile](../benchmarks/package-lock.json) with install scripts disabled, downloads the pinned Electron runtime and builds Tauri with its [Cargo lockfile](../benchmarks/tauri/src-tauri/Cargo.lock) and one Cargo job. Allow network access, several minutes and a few GiB of temporary space. Build products, dependency caches and the Electron profile are disposable. The Capillary-only command skips npm, Electron and Rust. Use `--only electron` or `--only tauri` to isolate either of the other apps.

Find the samples and summaries in `build/comparison-all.json` or `build/comparison-<framework>.json`. Pass `--output path.json` to keep a separate report. The runner discards one initial build and records one excluded launch per app. Measured launches rotate the starting framework each round. It runs only one app at a time.

## What the numbers include

The three apps share [one local page](../benchmarks/web/index.html) and [one measurement script](../benchmarks/web/main.js). Each opens a 480 × 360 window and keeps its count in the host process. The hosts use [Blood](../benchmarks/capillary/src/main.blood), [Electron main-process JavaScript](../benchmarks/electron/main.js) with a [sandboxed preload](../benchmarks/electron/preload.js), and [Rust](../benchmarks/tauri/src-tauri/src/main.rs). Capillary and Tauri use nonpersistent WKWebViews. Electron uses a temporary profile shared across its launches.

- **First reply** starts immediately before Python launches the executable inside the release app. JavaScript records `Date.now()` as soon as it verifies that the first awaited `read` returned zero. Both ends use the same system clock at millisecond resolution. The interval includes process creation and local page loading. It bypasses Finder and Launch Services and does not wait for a paint. Compare this separately from the [smoke build’s navigation timer](performance.md).
- **Serial IPC** measures 1,000 awaited `read` requests with one outstanding at a time after 50 untimed reads. JavaScript checks every reply and divides the batch duration from `performance.now()` by 1,000. Each launch contributes one batch average. After timing, JavaScript increments the counter and checks that a new read returns one before sending the result to stdout. A missing or invalid result fails the run.
- **Memory** uses [macOS physical footprint](../benchmarks/footprint.c) one second after each report. The combined value sums the host and its helpers for each launch before taking the median. Electron includes descendant processes. WebKit starts services through launchd, so the runner requires exactly one new WebContent, GPU and Networking process and checks that they exit with the app. If the helper set is ambiguous, the runner repeats the whole launch up to three times and records the discarded count in `discardedLaunches`. A fourth conflict stops the run. Avoid opening other webviews during sampling. This is a short snapshot. Shared services, GPU allocations and OS accounting can affect the totals. The sum does not measure peak use or incremental system RAM.
- **Installed size** sums regular file lengths in each arm64 app bundle, skipping symbolic links. Electron includes Chromium and Node. Capillary and Tauri rely on the system WebKit. The count excludes shared OS libraries, allocation overhead, archives and developer tools.
- **Warm build** times unchanged inputs through completion of an app bundle. Capillary runs `build` and relinks, Electron Packager repackages a cached runtime, and the Tauri CLI runs an optimized Cargo build with symbols stripped and bundles the result. Each tool can reuse different work. The [Tauri capability file](../benchmarks/tauri/src-tauri/capabilities/default.json) grants no extra permissions and keeps the directory Cargo tracks present, so unchanged builds can reuse the compiled app. These timings exclude initial dependency setup, installers, Developer ID signing and notarization.

A [final Capillary-only run](../benchmarks/results/macos-arm64-final.json) also reused the validated declarations for unchanged inputs. Five warm builds measured 253.3 ms at the median (246.9–263.8 ms). The ten launch samples recorded a median first reply of 227 ms and serial IPC of 95 µs. The cache is local to the build machine. Signed distribution and package builds compile from source.
