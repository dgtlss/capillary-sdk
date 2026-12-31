"""Local process measurements and allowlisted summaries of native crash reports."""
from collections import Counter
import contextlib
import datetime
import heapq
import http.client
import json
import math
import os
from pathlib import Path
import platform
import re
import statistics
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET


MIB = 1024 * 1024
MAX_REPORT = 64 * 1024
MAX_INPUT = 8 * MIB
MAC_PHASES = ("earlyInit", "state", "appKit", "webview", "window", "navigation")


def commands(commands):
    support = commands.add_parser("support", help="prepare a local support report without uploading anything",
                                  allow_abbrev=False)
    support.set_defaults(diagnostics_action=report_app, support=True)
    support.add_argument("--crashes", action="store_true", help="count local OS crash records by cause")
    support.add_argument("--profile", action="store_true", help="build and run a trusted project for measurements")
    profile = commands.add_parser("profile", help="measure startup, size, host memory, CPU and elapsed time")
    profile.set_defaults(diagnostics_action=report_app, support=False, profile=True, crashes=False)
    for command in (profile, support):
        group = command.add_argument_group("Workload" if command is profile else "Workload (requires --profile)")
        group.add_argument("--script", type=Path, help="trusted smoke script or native control steps")
        group.add_argument("--iterations", type=int, help="script runs per launch in shared state, 1–128 (default 1)")
        group.add_argument("--repeat", type=int, help="fresh launches, 1–100 (default 3)")
        group.add_argument("--timeout", type=int, help="seconds per launch, 1–3600 (default 30)")
        group.add_argument("--max-startup-ms", type=int, help="limit median navigation time")
        group.add_argument("--max-size-bytes", type=int, help="limit installed release size")
        group.add_argument("--max-memory-mib", type=int, help="limit highest host peak RSS")
        group.add_argument("--max-cpu-ms", type=int, help="limit host CPU time per launch")
        group.add_argument("--max-elapsed-ms", type=int, help="limit wall time from launch through exit")
    crashes = commands.add_parser("crashes", help="summarize local OS crash reports for this app")
    crashes.set_defaults(diagnostics_action=crash_reports)
    crashes.add_argument("--send", metavar="HTTPS_URL", help="POST this summary once to your collector")
    for command in (profile, crashes, support):
        command.add_argument("project", type=Path, nargs="?", default=Path.cwd())
        command.add_argument("--report", type=Path, help="save the summary as JSON")
        command.add_argument("--json", action="store_true", help="print JSON on stdout")


def output(args, report):
    data = (json.dumps(report, indent=2, allow_nan=False) + "\n").encode("utf-8")
    if len(data) > MAX_REPORT:
        raise ValueError("Diagnostics report exceeds 64 KiB.")
    if args.report:
        path = args.report
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=path.parent) as folder:
            staged = Path(folder) / "report.json"
            staged.write_bytes(data)
            staged.chmod(0o600)
            staged.replace(path)
    if args.json:
        print(data.decode("utf-8"), end="")
    return data


def windows_sampler():
    """Load ctypes and resolve the Windows counters before starting the timed process."""
    import ctypes as ct
    from ctypes import wintypes as wt

    class Counters(ct.Structure):
        _fields_ = [("cb", wt.DWORD), ("faults", wt.DWORD), ("peak", ct.c_size_t),
                    ("remaining", ct.c_size_t * 7)]

    kernel = ct.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.restype = wt.HANDLE

    def sample(child, deadline):
        handle = kernel.OpenProcess(0x0400 | 0x0010, False, child.pid)  # QUERY_INFORMATION | VM_READ
        if not handle:
            raise ct.WinError(ct.get_last_error())
        counters = Counters(ct.sizeof(Counters))
        peak = 0
        try:
            while True:
                if kernel.K32GetProcessMemoryInfo(wt.HANDLE(handle), ct.byref(counters), counters.cb):
                    peak = max(peak, counters.peak)
                else:
                    error = ct.get_last_error()
                    if child.poll() is None:
                        raise ct.WinError(error)
                    break
                # Even a process that exited before our first poll may still
                # expose peak and CPU counters through the open handle.
                if child.poll() is not None:
                    break
                if time.monotonic() >= deadline:
                    raise ValueError("Profile launch timed out.")
                time.sleep(0.01)
            # The open handle keeps the exited process's final time counters available.
            times = (wt.FILETIME * 4)()
            if not kernel.GetProcessTimes(wt.HANDLE(handle), *(ct.byref(t) for t in times)):
                raise ct.WinError(ct.get_last_error())
            ticks = sum((t.dwHighDateTime << 32) | t.dwLowDateTime for t in times[2:])
            return peak, ticks / 10000  # kernel + user, in 100 ns units
        finally:
            kernel.CloseHandle(wt.HANDLE(handle))
    return sample


def launch_usage(command, env, timeout):
    sample_windows = windows_sampler() if os.name == "nt" else None
    start = time.monotonic()
    deadline = start + timeout
    with subprocess.Popen(command, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as child:
        try:
            if sample_windows:
                peak, cpu = sample_windows(child, deadline)
            else:
                # wait4 returns usage for this launch, unlike cumulative RUSAGE_CHILDREN.
                while True:
                    pid, status, usage = os.wait4(child.pid, os.WNOHANG)
                    if pid:
                        child.returncode = os.waitstatus_to_exitcode(status)
                        peak = usage.ru_maxrss * (1 if sys.platform == "darwin" else 1024)
                        cpu = (usage.ru_utime + usage.ru_stime) * 1000
                        break
                    if time.monotonic() >= deadline:
                        raise ValueError("Profile launch timed out.")
                    time.sleep(0.01)
        finally:
            if child.returncode is None:
                child.kill()
        if child.returncode:
            raise ValueError("Profile launch failed. Run capillary smoke for renderer diagnostics.")
        if peak <= 0:
            raise ValueError("The OS did not return a host memory measurement.")
        return {"peakMemoryBytes": peak, "cpuMs": round(cpu, 3),
                "elapsedMs": round((time.monotonic() - start) * 1000, 3)}


def read_bounded(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected a regular diagnostics file.")
    if path.stat().st_size > MAX_INPUT:
        raise ValueError("Diagnostics input exceeds 8 MiB.")
    with path.open("rb") as source:
        data = source.read(MAX_INPUT + 1)
    if len(data) > MAX_INPUT:
        raise ValueError("Diagnostics input exceeds 8 MiB.")
    return data


def sample(exe, window, timeout, script=None, native=None, iterations=1):
    import cli

    with tempfile.TemporaryDirectory(prefix="capillary-profile-") as folder:
        env = {k: v for k, v in os.environ.items() if not k.startswith("CAP_TEST_")}
        body = cli.ROOT / "tests/ready.js"
        if native is not None:
            import plain
            steps = plain._steps(script, native, ValueError) * iterations
            if len(steps) > 128:
                raise ValueError("Native profiles allow at most 128 steps across all iterations per launch.")
            (Path(folder) / "steps.json").write_text(json.dumps(steps), encoding="utf-8")
        elif script is not None:
            body = Path(folder) / "workload.js"
            driver = (cli.ROOT / "tests/driver.js").read_text(encoding="utf-8")
            # Install one driver, await every run and discard return values before serialization.
            workload = script.read_text(encoding="utf-8")
            body.write_text(f"{driver}\nconst runWorkload = async () => {{\n{workload}\n}};\n"
                            f"for (let i = 0; i < {iterations}; i++) await runWorkload();\nreturn null;",
                            encoding="utf-8")
        env.update(CAP_TEST_DIR=folder, CAP_TEST_WINDOW=window, CAP_TEST_SCRIPT=str(body))
        usage = launch_usage([exe], env, timeout)
        path = Path(folder) / "result.json"
        if not path.is_file():
            raise ValueError("App closed before the profile launch finished.")
        try:
            result = json.loads(read_bounded(path))
        except (ValueError, RecursionError):
            raise ValueError("Invalid or oversized smoke result.") from None
        if not isinstance(result, dict):
            raise ValueError("Invalid smoke result.")
        if native is not None:
            states = result.get("states", [])
            if not isinstance(states, list) or len(states) != len(steps) or any(
                    not isinstance(state, dict) or any(state.get(k) != v for k, v in step.get("expect", {}).items())
                    for step, state in zip(steps, states)):
                raise ValueError("Native workload returned unexpected control values.")
        ready = result.get("readyMs")
        if type(ready) not in (int, float) or not 0 <= ready <= timeout * 1000:
            raise ValueError("Invalid navigation timing from the smoke host.")
        measurement = {"startupMs": ready, **usage}
        phases = result.get("phasesMs")
        if cli.SYSTEM == "macos" and native is None and isinstance(phases, dict):
            values = [phases.get(key) for key in MAC_PHASES]
            if (all(type(v) in (int, float) and 0 <= v <= ready + 0.01 for v in values)
                    and math.isclose(sum(values), ready, abs_tol=0.01)):
                measurement["phasesMs"] = dict(zip(MAC_PHASES, values))
        return measurement


@contextlib.contextmanager
def build_output():
    # Both cli.build and its compiler subprocesses write progress to stdout.
    sys.stdout.flush()
    saved = os.dup(1)
    try:
        os.dup2(2, 1)
        with contextlib.redirect_stdout(sys.stderr):
            yield
    finally:
        os.dup2(saved, 1)
        os.close(saved)


def measure(project, repeat, timeout, script=None, iterations=1):
    import cli

    # Separate, disposable builds preserve existing signed releases and smoke apps.
    base = cli.local(project, ".capillary")
    base.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=base) as folder:
        with build_output():
            bundle, _ = cli.build(project, dev_output=Path(folder) / "release")
            _, exe = cli.build(project, "smoke", dev_output=Path(folder) / "smoke")
        size = sum(p.stat().st_size for p in bundle.rglob("*") if p.is_file())
        spec = json.loads(cli.run(exe, "--capillary-describe", capture=True, timeout=timeout))
        window = next((w["id"] for w in spec["windows"] if w["visible"]), None)
        if window is None:
            raise ValueError("Profiling needs an initially visible window.")
        native = None
        if cli.config_for(project).get("renderer") == "native":
            native = next(w for w in spec["windows"] if w["id"] == window)
        return size, [sample(exe, window, timeout, script, native, iterations) for _ in range(repeat)]


def profile_options(args):
    limits = {"startupMs": args.max_startup_ms, "installedBytes": args.max_size_bytes,
              "peakMemoryBytes": None if args.max_memory_mib is None else args.max_memory_mib * MIB,
              "cpuMs": args.max_cpu_ms, "elapsedMs": args.max_elapsed_ms}
    limits = {key: limit for key, limit in limits.items() if limit is not None}
    if not args.profile:
        if limits or any(v is not None for v in (args.repeat, args.timeout, args.script, args.iterations)):
            raise ValueError("Workload options require support --profile to build and run the project.")
        return {}
    if args.repeat is None:
        args.repeat = 3
    if args.timeout is None:
        args.timeout = 30
    if args.iterations is None:
        args.iterations = 1
    if not 1 <= args.repeat <= 100 or not 1 <= args.timeout <= 3600:
        raise ValueError("Use --repeat 1–100 and --timeout 1–3600.")
    if not 1 <= args.iterations <= 128 or (args.iterations > 1 and not args.script):
        raise ValueError("Use --iterations 1–128 with an explicit --script for repeated workloads.")
    if any(not 0 <= limit <= 2**63 - 1 for limit in limits.values()):
        raise ValueError("Use nonnegative budgets that fit in 64 bits after conversion to bytes or ms.")
    if args.script and not args.script.is_file():
        raise ValueError("Missing profile script.")
    return limits


def collect_profile(project, args, limits):
    size, samples = measure(project, args.repeat, args.timeout, args.script, args.iterations)
    metrics = {"startupMs": statistics.median(s["startupMs"] for s in samples), "installedBytes": size}
    for key in ("peakMemoryBytes", "cpuMs", "elapsedMs"):
        metrics[key] = max(s[key] for s in samples)
    profile = {"iterations": args.iterations, "scripted": bool(args.script), "metrics": metrics,
               "samples": samples, "budgets": limits,
               "exceeded": [key for key, limit in limits.items() if metrics[key] > limit]}
    if all("phasesMs" in sample for sample in samples):
        profile["medianPhasesMs"] = {k: statistics.median(s["phasesMs"][k] for s in samples) for k in MAC_PHASES}
    return profile


def print_summary(report):
    if "sdkVersion" in report:
        print(f"{report['appId']} {report['version']} · {report['platform']} {report['architecture']} · "
              f"Capillary {report['sdkVersion']} · {report['renderer']} · {report['releaseProfile']}")
    crashes = report.get("crashes", {})
    if "count" in crashes:
        print(f"{crashes['count']} local crash report(s)")
        for cause, count in crashes["causes"].items():
            print(f"  {cause} × {count}")
    profile = report.get("profile", report)
    if "metrics" in profile:
        metrics = profile["metrics"]
        print(f"Median startup {metrics['startupMs']:.2f} ms ({len(profile['samples'])} launches, "
              f"{profile['iterations']} iteration(s) each)")
        if "medianPhasesMs" in profile:
            print("  Median phases (ms) " + ", ".join(
                f"{name} {ms:.2f}" for name, ms in profile["medianPhasesMs"].items()))
        print(f"Installed release {metrics['installedBytes']:,} bytes")
        print(f"Peak host memory {metrics['peakMemoryBytes'] / MIB:.2f} MiB")
        print(f"Maximum host CPU {metrics['cpuMs']:.2f} ms · elapsed {metrics['elapsedMs']:.2f} ms")


def report_app(args):
    import cli

    limits = profile_options(args)
    project = args.project.resolve()
    config = cli.config_for(project)
    report = {"appId": config["id"], "version": config["version"], "platform": cli.SYSTEM}
    failures = []
    if args.support:
        arch = platform.machine().lower()
        arch = {"amd64": "x86_64", "aarch64": "arm64"}.get(arch, arch)
        report.update(schemaVersion=1, sdkVersion=cli.VERSION, renderer=config.get("renderer", "web"),
                      releaseProfile=config.get("profile", cli.DEFAULT_PROFILE),
                      architecture=arch if arch in ("arm64", "x86_64") else "other")
    if args.crashes:
        try:
            events = local_crashes(config)
            causes = Counter(event["cause"] for event in events)
            report["crashes"] = {"status": "ok", "count": len(events), "causes": dict(causes.most_common())}
        except (ValueError, OSError):
            report["crashes"] = {"status": "unavailable"}
            failures.append("Crash records unavailable. Check OS logging and access.")
    if args.profile:
        try:
            profile = collect_profile(project, args, limits)
        except (cli.Problem, ValueError, OSError, subprocess.SubprocessError):
            if not args.support:
                raise
            report["profile"] = {"status": "failed"}
            failures.append("Profiling failed. Run capillary profile locally for details.")
        else:
            if args.support:
                report["profile"] = {"status": "ok", **profile}
            else:
                report.update(profile)
            if profile["exceeded"]:
                metrics = profile["metrics"]
                details = ", ".join(f"{k} ({metrics[k]} > {limits[k]})" for k in profile["exceeded"])
                failures.append("Profile budget exceeded for " + details)
    output(args, report)
    if not args.json:
        print_summary(report)
    if failures:
        raise ValueError(" ".join(failures))


# Never forward a raw log field as a cause, stack frame, module or error message.
SIGNALS = {4: "SIGILL", 5: "SIGTRAP", 6: "SIGABRT", 7: "SIGBUS", 8: "SIGFPE", 11: "SIGSEGV",
           24: "SIGXCPU", 25: "SIGXFSZ", 31: "SIGSYS"}
MAC_CAUSES = {"EXC_BAD_ACCESS", "EXC_BAD_INSTRUCTION", "EXC_ARITHMETIC", "EXC_BREAKPOINT",
              "EXC_CRASH", "EXC_RESOURCE", "EXC_GUARD", "EXC_SOFTWARE"}
WINDOWS_CAUSES = {"c0000005": "access violation", "c000001d": "illegal instruction",
                  "c0000094": "integer divide by zero", "c00000fd": "stack overflow",
                  "c0000374": "heap corruption", "c0000409": "fail fast", "e06d7363": "C++ exception"}


def record(timestamp, cause, version=None):
    day = datetime.date.fromisoformat(str(timestamp)[:10]).isoformat()
    item = {"date": day, "cause": cause}
    if isinstance(version, str) and re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,6}){2,3}", version):
        item["version"] = version
    return item


def mac_crashes(config):
    root = Path.home() / "Library/Logs/DiagnosticReports"
    for folder in (root, root / "Retired"):
        for path in folder.glob(config["name"] + "-*.ips"):
            try:
                first, rest = read_bounded(path).split(b"\n", 1)
                header = json.loads(first)
                if not isinstance(header, dict) or header.get("bug_type") != "309":
                    continue
                body = json.loads(rest)
                if not isinstance(body, dict):
                    continue
                bundle = body.get("bundleInfo")
                if not isinstance(bundle, dict) or bundle.get("CFBundleIdentifier") != config["id"]:
                    continue
                exception = body.get("exception")
                if not isinstance(exception, dict):
                    continue
                signal = exception.get("signal")
                cause = exception.get("type")
                if signal in SIGNALS.values():
                    cause = signal
                elif not isinstance(cause, str) or cause not in MAC_CAUSES:
                    cause = "unknown"
                yield record(header.get("timestamp"), cause, bundle.get("CFBundleShortVersionString"))
            except (OSError, ValueError, RecursionError):
                continue  # Incomplete or rotated system report.


def read_log(*command):
    try:
        with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL) as child:
            # A Timer also interrupts a blocking pipe read on Windows.
            timer = threading.Timer(15, child.kill)
            timer.start()
            try:
                data = child.stdout.read(MAX_INPUT + 1)
                if len(data) > MAX_INPUT:
                    raise ValueError("Local crash events exceed 8 MiB.")
                if child.wait():
                    raise ValueError("Cannot read local crash events. Check OS logging and access.")
                return data
            finally:
                timer.cancel()
                if child.poll() is None:
                    child.kill()
    except (OSError, subprocess.SubprocessError):
        raise ValueError("Cannot read local crash events. Check OS logging and access.") from None


def windows_crashes(config):
    name = config["name"] + ".exe"
    # Manifest names cannot contain XPath metacharacters.
    query = f"*[System[Provider[@Name='Application Error'] and EventID=1000] and EventData[Data='{name}']]"
    tool = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/wevtutil.exe"
    xml = read_log(tool, "qe", "Application", "/q:" + query, "/rd:true", "/c:100", "/f:xml", "/uni:true")
    try:
        root = ET.fromstring("<Events>" + xml.decode("utf-16-le").lstrip("\ufeff") + "</Events>")
    except (ET.ParseError, UnicodeError):
        raise ValueError("Could not parse Windows Application Error events.") from None
    for event in root:
        fields = event.findall("./{*}EventData/{*}Data")
        # Older Windows builds omit field names in event 1000.
        data = {f.get("Name"): f.text for f in fields}
        if len(fields) < 7 or data.get("AppName", fields[0].text) != name:
            continue
        package = data.get("PackageFullName")
        if package and not package.startswith(config["id"] + "_"):
            continue
        code = (data.get("ExceptionCode", fields[6].text) or "").lower().removeprefix("0x")
        stamp = event.find("./{*}System/{*}TimeCreated")
        if stamp is not None:
            try:
                yield record(stamp.get("SystemTime"), WINDOWS_CAUSES.get(code, "unknown"),
                             data.get("AppVersion", fields[1].text))
            except ValueError:
                continue


def linux_crashes(config):
    rows = read_log("/usr/bin/journalctl", "--no-pager", "-n", "1000", "-o", "json",
                    "--output-fields=COREDUMP_EXE,COREDUMP_SIGNAL", "COREDUMP_UID=" + str(os.getuid()),
                    "MESSAGE_ID=fc2e22bc6ee647b6b90729ab34a250b1")
    for row in rows.splitlines():
        try:
            data = json.loads(row)
            if not isinstance(data, dict) or Path(data["COREDUMP_EXE"]).name != config["name"]:
                continue
            when = datetime.datetime.fromtimestamp(int(data["__REALTIME_TIMESTAMP"]) / 1e6, datetime.timezone.utc)
            yield record(when, SIGNALS.get(int(data["COREDUMP_SIGNAL"]), "unknown"))
        except (ValueError, KeyError, TypeError, OverflowError, OSError, RecursionError):
            continue


def collector(url):
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?(?:/[A-Za-z0-9._~-]*)*", url):
        raise ValueError("Use an HTTPS collector URL without credentials, query or fragment.")
    endpoint = urlsplit(url)
    if endpoint.port == 0:
        raise ValueError("Invalid collector port.")
    return endpoint


def send_summary(endpoint, data):
    connection = http.client.HTTPSConnection(endpoint.hostname, endpoint.port, timeout=10)
    try:
        connection.request("POST", endpoint.path or "/", body=data, headers={"Content-Type": "application/json"})
        status = connection.getresponse().status
        if not 200 <= status < 300:
            raise ValueError(f"Crash collector returned HTTP {status}. Redirects are disabled.")
    except (OSError, http.client.HTTPException):
        raise ValueError("Could not submit the crash summary over HTTPS.") from None
    finally:
        connection.close()


def local_crashes(config):
    import cli

    reader = {"macos": mac_crashes, "windows": windows_crashes, "linux": linux_crashes}.get(cli.SYSTEM)
    if reader is None:
        raise ValueError("Crash diagnostics require macOS, Windows or Linux.")
    return heapq.nlargest(100, reader(config), key=lambda event: event["date"])


def crash_reports(args):
    import cli

    config = cli.config_for(args.project.resolve())
    endpoint = collector(args.send) if args.send is not None else None
    events = local_crashes(config)
    data = output(args, {"appId": config["id"], "platform": cli.SYSTEM, "crashes": events})
    if not args.json:
        print(f"{len(events)} local crash report(s) for {config['id']}")
        for event in events:
            print(event["date"], event["cause"], event.get("version", ""))
    if endpoint and events:
        send_summary(endpoint, data)
        print("Sent crash summary.", file=sys.stderr)
