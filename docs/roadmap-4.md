# Development milestone 4.0 release and migration

Capillary 4.0 gives desktop apps a choice between a webview, a hybrid window and a native widget form. It adds tools for keeping bulk data and CPU work in Blood. The renderer can request a page, a set of search hits or a typed range.

Use the [portable SDK](sdk.md) or the private tag `v4.0.0` with Blood 0.0.26. Run the examples below from the SDK root. Use `capillary.cmd` in a Windows x64 developer shell.

| Milestone | Available in 4.0 | Try it |
| --- | --- | --- |
| 3.1 | [Mapped files and typed binary output](buffers.md) with window grants and bounded reads | `capillary run examples/buffers` |
| 3.2 | [Parallel Blood jobs](compute.md) with priorities, progress, cancellation and quotas | `capillary run examples/compute` |
| 3.3 | [Columnar datasets](dataset.md) with filtering, sorting, totals and paging | `capillary run examples/ledger` |
| 3.4 | [Indexed full-text search](search.md), fuzzy matches, highlights and snapshots | `capillary run examples/search` |
| 3.5 | [Parallel layout, hit testing and WebGL2 drawing](scene.md) with Canvas fallback | `capillary run examples/scene` |
| 3.6 | [Native forms](plain.md) with AppKit, GTK or Win32 | `capillary run examples/plain` |
| 3.7 | [Large log navigation](trace.md) and [macOS file, PDF, archive and image tools](servicekit.md) | `capillary run examples/trace` |
| 3.8 | [Persistent network jobs](jobs.md) and conditional sync with a separate scheduler | [Bulletin walkthrough](../examples/jobs/README.md) |
| 3.9 | [Performance measurements](performance.md), endurance and [matched million-row apps](comparison-4.md) | `capillary profile examples/plain` |
| 4.0 | SDK, declaration files, editor support and offline guides | `capillary docs build` |

## Upgrade an existing project

1. Commit or back up your source and saved data. Pin the SDK and keep the app’s ID, version and update channel. An ordinary web or hybrid app needs no new manifest fields.
2. Rebuild the app and native host together. Window declarations now include `compute` and `controls`. The bridge adds binary delivery tags. Update any custom inspection fixtures and adapters. Rebuild a vendored SDK as one unit.
3. For a web project, create a temporary counter with `capillary new Reference`. Copy its self-contained `capillary.d.ts` after checking for local changes. Keep custom command types separate. Optional methods are available only when enabled.
4. Add only the engines you need. Declare the matching Blood dependencies and window commands. Use ordinary `capillary dev` for compute, native forms or state without a JSON representation. The UI builder in Studio still targets web projects.
5. Run `capillary test`, `capillary smoke` and `capillary package` on each target. Check existing files, installer permissions, upgrade paths and signing identity before distributing an app. This SDK upgrade does not publish any app updates.

## Scope and trade-offs

- [Ledger](../examples/ledger/README.md) keeps ten million generated rows in memory and pages 100 at a time. Use [Trace](trace.md) for bounded reads from a file that need not fit in RAM.
- Strata opens a separate large project in a read-only map. An editable neighbourhood contains one selected table and up to 24 neighbours. The original editor keeps its existing limits.
- Binary views share a renderer buffer. OS webview transport can copy data. Compute limits require cooperative checkpoints. The widget-only host supports forms and omits web services and built-in updates.
- ServiceKit is an optional macOS helper. Its on-device classifier uses Apple Vision’s built-in model. Persistent network jobs use a separately running scheduler. Installing Capillary starts no services.

## Verify the SDK

Run `python3 tools/verify.py` with a desktop session. Ubuntu needs the web and native packages in the [CLI guide](cli.md#requirements). Use `dbus-run-session -- xvfb-run -a python3 tools/verify.py` on headless Linux. The [Windows workflow](../.github/workflows/windows.yml) uses a disposable signing certificate. On macOS run `./tests/macos-signing.sh --updates` to exercise signing and Sparkle with temporary credentials. For larger workloads see the [measurement guide](performance.md).
