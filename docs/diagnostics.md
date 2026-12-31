# Local support reports, profiling and crashes

Start with `capillary support` in the project directory. It reads the manifest and prints a short summary without building the app, opening crash logs or writing a file. Add `--json` to inspect the exact fields, or `--report` to save them. The commands below run from the SDK checkout.

```sh
./capillary support templates/basic --json
./capillary support templates/basic --crashes --report build/counter-support.json
```

The base report includes `schemaVersion`, the app ID and version, the local SDK version, platform, architecture, renderer and configured release profile. A project manifest describes the checkout you selected. For an issue in a shipped app, use the matching project revision and SDK.

Choose the extra evidence you need.

- **Unexpected exit.** Add `--crashes` for counts by cause from up to 100 existing [local crash records](#inspect-native-crashes). The support report omits event dates, versions and individual records. Run `capillary crashes` separately if you need the day to investigate in OS tools.
- **Slow startup or resource growth.** Add `--profile` to build and run a trusted project. This accepts the same workloads and budgets as `capillary profile`. Only this option runs project code in a support report. A workload can access resources available to the app.
- **Both.** Combine the flags. Crash counts are collected before the test launches. A successful section has `status` set to `ok`. If the log query fails or profiling fails, the CLI saves the other evidence, marks the affected section `unavailable` or `failed` respectively, and exits nonzero. A successful profile can still exceed a budget. Check `profile.exceeded` in that case.

```sh
./capillary support templates/basic --crashes --profile \
  --script templates/basic/tests/smoke.js --iterations 5 --repeat 3 \
  --max-cpu-ms 2000 --max-elapsed-ms 5000 --report build/counter-support.json
```

**Review the JSON before sharing it.** Support reports stay local. There is no upload option for `support`. Reports omit source paths, machine names, user names, environment variables, script text and results, control values, document titles, stack traces and raw log messages. The configured app ID can identify your project. Build output goes to stderr and can contain private paths. Keep it separate.

JSON output is limited to 64 KiB. File writes replace the destination atomically, with mode `0600` on POSIX systems. On Windows choose a folder with suitable access controls. Relative report paths start at the current directory.

## Set performance budgets

From the SDK checkout, run a sample with limits suitable for catching large regressions.

```sh
./capillary profile templates/basic --repeat 5 \
  --max-startup-ms 1500 --max-size-bytes 2000000 --max-memory-mib 256 \
  --report build/counter-profile.json
```

On Windows use `.\capillary.cmd` in the [developer shell](windows.md#prepare-a-development-machine). On headless Linux prefix the command with `dbus-run-session -- xvfb-run -a`. The webview needs a desktop session.

Each limit is optional. Equality passes. A larger value causes a nonzero exit **after** writing the report, so CI can retain the raw samples and the `exceeded` list. Add `--json` for the same JSON on stdout.

| Metric | Calculation | Budget |
| --- | --- | --- |
| `startupMs` | Median time from early native startup to navigation completion in the first visible window | `--max-startup-ms` |
| `installedBytes` | Sum of regular file sizes in a local release build, including assets and bundled libraries | `--max-size-bytes` |
| `peakMemoryBytes` | Largest observed peak resident memory of the native smoke host across launches | `--max-memory-mib` × 1,048,576 |
| `cpuMs` | Largest user plus kernel CPU time charged to a launch | `--max-cpu-ms` |
| `elapsedMs` | Longest wall time from spawning the process through workload completion and observed exit | `--max-elapsed-ms` |

The CLI makes temporary release and smoke builds under the project's `.capillary` directory, preserving existing releases. The size excludes archive compression, shared runtimes and distribution extras such as installers. The smoke build runs the SDK's [readiness check](../tests/ready.js) with disposable storage. It includes the first launch and skips project-specific test scripts. Use `--repeat` for 1–100 launches (default 3) and `--timeout` for 1–3600 seconds per launch (default 30). A failed launch stops the profile. Use [smoke tests](cli.md#smoke-tests) to investigate renderer errors or wait for a particular UI state.

Navigation timing excludes compilation and can finish before first paint. On macOS, a web host with startup instrumentation reports six non-overlapping durations in each sample's `phasesMs`. These cover early initialization (`earlyInit`), creation of app state (`state`), AppKit setup (`appKit`), webview setup (`webview`), window construction (`window`) and the remaining wait for navigation (`navigation`). The CLI includes the phases when they sum to startup time within 0.01 ms. With complete samples, `medianPhasesMs` lists the medians for each stage. These separate medians can sum to a different value than median startup.

macOS and Linux use `wait4` for peak memory and CPU. Windows uses `GetProcessTimes` for CPU and samples the kernel's peak working set every 10 ms, which can miss a peak just before exit. Exit polling adds roughly one polling interval of uncertainty to elapsed time. CPU time can exceed elapsed time on multiple cores. The CLI does not sum separate webview, GPU or renderer processes.

### Repeat a workload

Use `--script` to exercise the first visible window with the [smoke driver](cli.md#smoke-tests). Each launch has fresh test storage. Within a launch, `--iterations` repeats a trusted script sequentially in the **same running app**. It defaults to 1 and accepts up to 128. Write the script so each pass leaves the UI ready for the next pass. A thrown error fails the launch. The CLI discards return values.

```sh
./capillary profile templates/basic --script templates/basic/tests/smoke.js --iterations 10 --repeat 3
./capillary profile examples/plain --script examples/plain/tests/smoke.json --iterations 5 --repeat 3
```

For a [native form](plain.md), startup measures widget readiness. The CLI repeats the JSON sequence and checks every expected value. A launch allows 128 steps in total across all iterations. Smoke results are capped at 8 MiB.

Compare one iteration with ten using the same project, machine and launch count. A jump in peak memory can point to retained state or one-time cache setup. Use a process profiler to distinguish them. CPU and elapsed budgets apply to the entire launch, including startup and shutdown. Increase `--timeout` for longer workloads.

See the [sustained hybrid test](roadmap-2.md#release-checks) for a two-minute workload.

### Sample measurements

These measurements used five launches each on macOS 27.3 arm64 with Blood 0.0.26. All four passed the limits above. Compare changes on the same machine with similar system load. Set limits for each target from its own measurements.

| Project | Median startup | Installed bytes | Peak host memory |
| --- | ---: | ---: | ---: |
| `templates/basic` | 204.76 ms | 334,461 | 88.47 MiB |
| `templates/notes` | 202.43 ms | 363,108 | 88.42 MiB |
| `examples/pace` | 187.56 ms | 337,333 | 88.14 MiB |
| `examples/ink` | 193.73 ms | 978,760 | 88.34 MiB |

For bridge latency, native calls and archive sizes see [Measuring Capillary](performance.md).

## Inspect native crashes

```sh
./capillary crashes templates/basic
./capillary crashes templates/basic --json --report build/crashes.json
```

The command reads the project manifest and local OS records. Windows and Linux log queries have a 15-second timeout and an 8 MiB output limit. It doesn't build or run the app, install a handler, enable crash collection or alter OS reporting preferences. It lists up to 100 matching crashes, newest day first. Each entry contains the day, a known signal or exception category (otherwise `unknown`), and a numeric version when available. For example, a Mac report might produce the following summary.

```json
{
  "appId": "dev.capillary.counter",
  "platform": "macos",
  "crashes": [
    { "date": "2026-02-03", "cause": "SIGSEGV", "version": "0.1.0" }
  ]
}
```

| Host | Source and matching rules | Investigate locally |
| --- | --- | --- |
| macOS | Current user's DiagnosticReports and Retired folders, app-named `.ips` crash files up to 8 MiB with matching bundle ID | Open Console → Crash Reports and find the app and day |
| Windows | Latest 100 Application Error events with ID 1000 for the executable name, checking package identity when present | Open Event Viewer → Windows Logs → Application |
| Linux | Most recent 1,000 systemd-coredump journal entries for this user, matched by executable name | Run `coredumpctl list` if available |

On Linux and for unpackaged Windows apps, another executable with the same name can match. Check the local OS entry before sharing. A day uses the Mac report's date or UTC on Windows and Linux. A missing record can mean the OS disabled logging, rotated the entry or denied access. An empty list doesn't establish that the app never crashed. Renderer exceptions belong in the [development console and smoke tests](cli.md#development-loop).

### Optional self-hosted collector

Only the separate `crashes` command supports submission. Review the local summary first. To submit the current matching records, supply your own HTTPS endpoint explicitly.

```sh
./capillary crashes templates/basic --send https://reports.example.org/v1/crashes
```

The command reads the logs again and sends one `application/json` POST containing the same bytes as that run's `--report`. With no matches it sends nothing. The collector must present a trusted certificate and respond with a 2xx status. Redirects, embedded credentials, queries and fragments are refused. There are no retries, background submissions or persistent destinations. Repeating the command may submit the same events again.

The summary excludes source paths, usernames, machine identifiers, raw exception text, stack traces, document titles, renderer logs, memory dumps and precise timestamps. The collector still sees the connection's source IP, the configured app ID and the summary fields. Keep raw OS reports on the affected machine.
