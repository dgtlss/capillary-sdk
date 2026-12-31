# Development milestone 2.0 release checklist

The milestones below ship together in SDK tag `v2.0.0`. For the previous compatibility policy and baseline, see [Capillary 1.0](roadmap.md).

| Milestone | Included in 2.0 | How to check it |
| --- | --- | --- |
| 1.1 | [Interactive project creation](ecosystem.md) and [hot edits](hot.md) with error recovery | Run `python3 tests/dev.py` in a desktop session |
| 1.2 | Native toolbars, sidebars, Settings, title bars and optional system materials | Compare [macOS](hybrid-mac.md), [Windows](hybrid-windows.md) and [Linux](hybrid-linux.md) |
| 1.3 | [Migrations, named statements and pools](database.md) for SQLite, PostgreSQL and MySQL | Run `python3 tests/database_test.py` with Go installed. Set `CAPILLARY_DB_DOCKER=1` for disposable servers |
| 1.4 | Incremental builds, cached host objects, size optimization and [workload profiling](diagnostics.md) | Run `python3 tests/cache_test.py` and [benchmark the SDK](performance.md) |
| 1.5 | [Universal macOS DMGs, Windows setup programs, AppImages and Debian packages](installers.md) | Check installer contents, target architecture and launch on each target |
| 1.6 | [Pinned Blood packages, Vite templates](ecosystem.md) and [Capillary UI](ui.md) | Set `CAPILLARY_TEST_VITE=1` and run `python3 tests/scaffolds_test.py` with Node and npm |
| 1.7 | [Studio](studio.md) window design, permissions, SQLite inspection and release review | Run `./capillary studio examples/ink --smoke --minimum --appearance dark` |
| 1.8 | Optional [Server](server.md) for updates, counts, crash summaries, device activation and licensing | Run `python3 -m unittest discover -s server -p 'test_*.py'` |
| 1.9 | Compatibility, keyboard, trust boundary and sustained workload checks | Run the checks below |
| 2.0 | [Hybrid controls](hybrid.md) coordinated in Blood with a local renderer | Run `./capillary smoke examples/ledger` and `./capillary smoke tests/hybrid` |

## Upgrade from 1.0

1. Pin the SDK to `v2.0.0` and keep Blood 0.0.26. Run `capillary doctor`. Keep the same application ID, signing identities, storage keys, update keys and URLs. The upgrade leaves grants, external services and telemetry opt-in.
2. Check exhaustive matches on `capillary.Kind` for the new `.Control` case. Existing windows default to standard chrome and empty control lists. Refresh copied [renderer types](../renderer/capillary.d.ts) and regenerate app declarations if used.
3. If a development page relies on a reload after a stylesheet edit, test with [hot CSS](hot.md). JavaScript module replacement requires registration. Continue using a full reload for unhandled edits.
4. Run `capillary inspect --json`, `capillary test`, `capillary smoke` and `capillary package` on each platform. Verify saved data with a copy. Optional migrations apply only when requested.
5. Keep the original [signed update channel](updates.md) for installed clients. The new offline installers are separate outputs. A universal DMG does not convert an existing architecture-specific update feed.

## Compatibility commitments

Within 2.x the documented manifest, Blood entry points, renderer calls, control value formats and CLI options are the supported surface. New event kinds and optional fields can appear. Handle unknown events defensively. Rebuild native and Blood code together. Generated headers, ABI numbers, internal transport, build cache, Studio sessions and staging paths can change. The pinned compiler still has an experimental ABI.

Build on each target OS. The macOS build host is Apple Silicon running macOS 15 or later. Intel execution can be checked under Rosetta with `--verify-intel`. Windows targets x64 with WebView2. Linux needs GTK 3 and WebKitGTK 4.1. The [1.0 service matrix](roadmap.md#supported-surface) still applies. Packaged database helpers require the macOS or Windows process service. Linux can use the database CLI. Server is single-tenant and binds to loopback. Hosting it externally requires a secured HTTPS reverse proxy.

## Release checks

Run `python3 tools/verify.py` on a desktop with Node and TypeScript on PATH. On headless Linux use `dbus-run-session -- xvfb-run -a python3 tools/verify.py`. The suite exercises real system webviews, native controls, hot edits, stored data, denial paths, extracted releases, packaged launch and Studio. Run the [Windows workflow](../.github/workflows/windows.yml) with its disposable certificate and Ink upgrade option. On macOS run `./tests/macos-signing.sh --updates` with the isolated test keychain.

The focused security review covers the following boundaries.

- **Renderer to native** — The host supplies window identity and event kind. Blood checks declared control IDs, enabled state and values. Verify denied commands in [the trust probe](../tests/trust.js), invalid controls in [core tests](../core/core_tests.blood) and the absence of test and development hooks in [extracted apps](../tools/verify.py).
- **Build inputs** — Projects and reviewed plugin source execute with developer privileges. Pin the registry index. Keep build caches private to the build worker. Use `CAPILLARY_NO_CACHE=1` to bypass native object reuse on a clean release worker. Keep database credentials out of web assets.
- **Server** — Publisher and administrator use separate credentials. Review [Server deployment](server.md) before enabling a public origin. Crash reports and licensing are disabled by default. The SDK tests use fixtures and loopback. Production proxy, backup and account policies require separate review.

[Ledger’s smoke test](../examples/ledger/tests/smoke.js) exercises keyboard traversal, the command palette, split resizing, validation and theme changes. Check focus, contrast, text scaling and screen reader output with representative users on each platform. To run the automated checks, supply a trusted local copy of axe-core 4.11.1.

```sh
python3 tests/accessibility.py /path/to/axe-core/axe.min.js
```

The [runner](../tests/accessibility.py) copies both example apps into temporary directories and adds the scanner only to those copies. At the minimum window size it checks Ledger’s workspace, palette and form plus the 13 Studio views, in light and dark themes. The release check on macOS found no automated violations across those 32 states after adding keyboard focus to Studio’s scrolling content. Review axe’s manual checks separately. Automated checks alone cannot certify accessibility.

To stress a single running session for two minutes, run the following command. Repeat to compare the host high-water mark across fresh launches. The [workload](../tests/hybrid/tests/stability.js) checks event delivery, batches of 32 concurrent renderer calls and silent control updates. The peak excludes separate webview processes. This test covers short sustained activity and cannot establish multi-day stability.

```sh
./capillary profile tests/hybrid --repeat 1 --timeout 200 \
  --script tests/hybrid/tests/stability.js --report build/soak.json
```
