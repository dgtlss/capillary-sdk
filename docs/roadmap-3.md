# Development milestone 3.0 release and migration

Use the [portable SDK](sdk.md) or tag `v3.0.0` with Blood 0.0.26. Run `capillary doctor` before building. For a new project, [Pulse](../examples/pulse/README.md) is a small example of two windows, shared state, native editing and a local router.

| Milestone | Available in 3.0 | Try it |
| --- | --- | --- |
| 2.1 | [Batch IPC](state.md), earlier WebKit startup, lazy service queues, local build cache and [performance limits](performance.md) | [Matched counter comparison](comparison.md) |
| 2.2 | [Interactive debugger and state history](developer-tools.md), [live Blood updates](live-blood.md) | `capillary dev examples/pulse --live` |
| 2.3 | [Background timers, power events, notification activation and shortcuts](desktop-background.md) | `capillary smoke tests/desktop` |
| 2.4 | [Sortable virtual grids, cell editors, charts, segmented controls and reordering](ui.md) | `capillary run examples/ledger` |
| 2.5 | [HTTP streams, WebSockets, OAuth device flow and scheduled snapshots](network.md) | `capillary network init` in a project |
| 2.6 | [Shared Blood state, control bindings, routes and service scopes](state.md) | `capillary smoke examples/pulse` |
| 2.7 | [Signed channels and differential delivery](updates.md), [staged rollouts and feed rollback](server.md) | Test a staged update on an isolated feed |
| 2.8 | [Studio visual builder, interactive preview and debugging](studio.md) | `capillary studio examples/ink` |
| 2.9 | Permission checks, accessibility and sustained workloads | Run the verification steps below |
| 3.0 | [SDK and offline reference](sdk.md), [package registry](ecosystem.md), [Electron migration](migrate.md) and optional [self-hosted Cloud](server.md) | `capillary docs build` |

## Upgrade from 2.x

1. Keep application IDs, storage keys, signing identities, update keys and feed URLs. Compare `capillary inspect --json` before and after. New state grants and control bindings default to empty. Review any existing events under `cap.state.*` and move them out of this internal namespace.
2. Refresh the SDK portion of `capillary.d.ts`, preserving application declarations. Regenerate `capillary types` if used. Review local copies of UI assets before updating them. The [optional modules](state.md#routes-and-local-services) are copied only on request.
3. Use `capillary dev` for the existing restart behavior. The live option needs JSON-compatible state. Time travel restores data through application callbacks. It cannot undo external effects.
4. Test saved data on a copy. Run `capillary test`, `capillary smoke` and `capillary package` on every target. Build against the [platform requirements](cli.md#requirements). Back up the server database before the [Cloud upgrade](server.md).
5. Keep the existing release channel for installed apps. Rollout cohorts require an opted-in Mac client. Windows uses App Installer. Automatic feed rollback needs a trusted monitor and only changes future update discovery.

## Verification and scope

Run `python3 tools/verify.py` in a desktop session. For headless Linux use `dbus-run-session -- xvfb-run -a python3 tools/verify.py`. The suite includes app and package edits, recovery after compiler errors, declared grants, renderer isolation, command batches, state bindings, real webviews and extracted apps. Test signed macOS feeds with `./tests/macos-signing.sh --updates`. The [Windows workflow](../.github/workflows/windows.yml) uses disposable signing credentials.

The local review covered per-window state reads, command preflight, reserved native commands, failed-effect cleanup, release exclusion of development hooks, opt-in HTTP and rollout authorization. The [server tests](../server/test_server.py) exercise state conflicts, replay handling and recovery. This is a focused engineering review. Production deployments still need their own access, retention and backup policies.

On macOS, `python3 tests/accessibility.py /path/to/axe.min.js` with axe-core 4.11.1 checked 32 Ledger and Studio states in light and dark appearances with no automated violations. Test keyboard and assistive technology flows manually as well. A two-minute [hybrid workload](../tests/hybrid/tests/stability.js) completed 5,493 native control cycles and 175,776 reads. Repeat with `capillary smoke tests/hybrid --script tests/hybrid/tests/stability.js --timeout 205` to assess sustained activity on another host.

The CLI network clients are separate workers. The app renderer retains its local-only connection policy. The Studio builder exports one visible window. Electron migration handles recognizable static patterns and reports manual work. Cloud is optional, self-hosted and disabled unless configured. No analytics or adoption upload starts automatically.

## Compatibility policy

Within 3.x the documented manifest fields, app entry points, renderer calls, event shapes, CLI commands and control value formats are the compatibility surface. New grants default to off. The internal packet format, generated native headers, development inspector, live session snapshot format and build caches can change. Rebuild the native host and Blood library together when updating the SDK.
