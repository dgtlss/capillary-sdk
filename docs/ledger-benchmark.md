# Capillary 1.0.0, Tauri and Electron

We ran three release builds of the same million-row ledger on an Apple M5 with 16 GiB of memory and macOS 27.3. The apps used Capillary 1.0.0 with Blood 0.0.26, Tauri 2.13.1 and Electron 45.8.3.

## Million-row ledger

Each app generated the same transactions at startup and answered the same requests. We recorded 15 launches per app, rotating the order and excluding a warmup. The table shows the median and observed range across launches. Build times use five warm builds. Installed size comes from one final bundle.

| Measurement | Capillary | Tauri | Electron |
| --- | --- | --- | --- |
| Installed bytes | 720,402 | 6,445,722 | 262,834,558 |
| Host and helpers (MiB) | 82.3 (75.8–89.4) | 90.5 (84.3–92.8) | 102.1 (100.5–118.1) |
| Filtered sum (µs) | 135.4 (125.0–156.2) | 385.4 (385.4–437.5) | 1,206.2 (1,186.5–1,271.9) |
| First reply (ms) | 284.0 (247.0–297.0) | 349.0 (274.0–401.0) | 337.0 (308.0–353.0) |
| Initial serial IPC (µs) | 69.0 (66.0–75.0) | 142.0 (138.0–149.0) | 56.4 (53.4–58.8) |
| Later serial IPC (µs) | 52.3 (51.3–53.7) | 129.3 (127.0–133.0) | 53.8 (51.3–54.7) |
| Warm build (ms) | 280.3 (272.8–282.7) | 464.6 (460.6–709.6) | 1,046.9 (1,019.0–1,129.3) |

[Raw ledger samples](../benchmarks/results/macos-arm64-ledger-sdk-1.0.0.json)

The filtered sum uses the second pass, when all three apps use a zero-or-one mask. Blood scans with up to four threads. Rust and JavaScript each use one. Each request includes messaging, the full scan and a correctness check. The results reflect these implementations on one machine.

## Method

- The host keeps three unsigned 32-bit columns in memory. Each request sums amounts for one category and date range. The test uses no database, index or cached answers. Each pass averages 96 sequential requests after warmup.
- The first reply includes launching the app, loading the page, generating the data and verifying the row count. It does not wait for first paint.
- Initial IPC averages 1,000 awaited row-count reads after 50 warmups. Later IPC uses 3,000 reads after both query passes. Each read makes a separate host request.
- Memory is the combined physical footprint of the host and its helpers one second after the final report. Peak usage can differ. Installed size excludes symlinks and shared system libraries. Capillary and Tauri use the system webview.
- Warm builds repackage unchanged inputs after one excluded build. Each tool reuses different cached work. Installers and notarization are excluded.

## Reproduce the comparison

Run from the SDK checkout on a logged-in Apple Silicon Mac with Xcode Command Line Tools, Python 3.9+, Blood 0.0.26, Node 22.12+ with npm, and Rust with Cargo. The [runner](../benchmarks/compare.py) verifies answers independently.

```sh
python3 benchmarks/test_compare.py
python3 benchmarks/compare.py --workload ledger --runs 15 --builds 5 --cache-dir "$HOME/Library/Caches/capillary-comparison"
```
