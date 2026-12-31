#!/usr/bin/env python3
"""Build and measure matching local release apps on Apple Silicon."""
import argparse
from contextlib import contextmanager
from functools import lru_cache
import json
import math
import os
from pathlib import Path
import platform
import plistlib
import re
import select
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
APPS = ("capillary", "electron", "tauri")
ELECTRON = "45.8.3"
SDK = [sys.executable, ROOT / "capillary"]


class AmbiguousHelpers(RuntimeError):
    """Another webview may have launched during this sample."""


def output(*command, **kwargs):
    return subprocess.check_output(command, text=True, **kwargs).strip()


def ledger_cases():
    # Independent oracle: aggregate once by category and day, then slice
    # those buckets. Only the requests and expected answers enter the page.
    buckets = [[0] * 365 for _ in range(16)]
    seed = 42
    for _ in range(1_000_000):
        seed = seed * 48271 % 2147483647
        category = seed % 16
        seed = seed * 48271 % 2147483647
        day = seed % 365
        seed = seed * 48271 % 2147483647
        buckets[category][day] += seed % 1_000_000 + 1

    def case(category, first, end):
        return [category, first, end, sum(buckets[category][first:end])]

    return {
        "boundaries": [case(0, 0, 365), case(15, 0, 1), case(1, 364, 365), case(5, 20, 20)],
        "queries": [case(0, 0, 90), case(7, 45, 120), case(5, 91, 182), case(12, 123, 310),
                    case(11, 315, 365), case(4, 100, 330), case(14, 88, 128), case(3, 1, 364)],
    }


def fixtures(work, apps, workload):
    ignore = shutil.ignore_patterns(".capillary", "node_modules", ".DS_Store", "target", "gen")
    cases = ledger_cases() if workload == "ledger" else None
    for app in apps:
        project = work / app
        shutil.copytree(HERE / app, project, ignore=ignore)
        shutil.copytree(HERE / "web", project / "web", ignore=ignore)
        if cases:
            # Keep the counter's locked packaging inputs and replace only app code.
            shutil.copytree(HERE / "ledger" / app, project, dirs_exist_ok=True, ignore=ignore)
            shutil.copytree(HERE / "ledger/web", project / "web", dirs_exist_ok=True, ignore=ignore)
            (project / "web/queries.js").write_text("".join(
                f"const {key} = {json.dumps(value)};\n" for key, value in cases.items()))
        if app == "tauri" and workload != "counter":
            config = project / "src-tauri/tauri.conf.json"
            settings = json.loads(config.read_text())
            settings["app"]["windows"][0].update(title="Ledger" if cases else "Counter", focus=False)
            config.write_text(json.dumps(settings))


def prepare(work, apps, workload="counter", cache=None):
    # Optional dependency cache. App sources, targets and profiles stay disposable.
    cache = cache or work
    env = dict(os.environ, HOME=str(work), CFFIXED_USER_HOME=str(work),
               CARGO_HOME=str(cache / "cargo"), CARGO_BUILD_JOBS=os.environ.get("CAPILLARY_CARGO_JOBS", "1"),
               RUSTUP_HOME=os.getenv("RUSTUP_HOME", str(Path.home() / ".rustup")),
               npm_config_cache=str(cache / "npm"), ELECTRON_CACHE=str(cache / "downloads"))
    for key in ("ELECTRON_RUN_AS_NODE", "CARGO_TARGET_DIR", "CAPILLARY_NO_CACHE"):
        env.pop(key, None)
    versions = {"python": platform.python_version(), "clang": output("clang", "--version").splitlines()[0]}
    subprocess.run(["clang", "-Wall", "-Werror", HERE / "footprint.c", "-o", work / "footprint"], check=True)
    if "capillary" in apps:
        blood = os.getenv("BLOOD") or shutil.which("blood") or Path.home() / ".blood/bin/blood"
        env["BLOOD"] = str(Path(blood).resolve())
        versions.update(capillary=output(*SDK, "--version"), blood=output(env["BLOOD"], "--version"))
    if "electron" in apps or "tauri" in apps:
        for path in ("package.json", "package-lock.json"):
            shutil.copyfile(HERE / path, work / path)
        subprocess.run(["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=work, env=env, check=True)
        versions.update(node=output("node", "--version"), npm=output("npm", "--version"))
        packages = json.loads((HERE / "package.json").read_text())["devDependencies"]
        if "electron" in apps:
            versions.update(electron=ELECTRON, packager=packages["@electron/packager"])
        if "tauri" in apps:
            versions.update(tauri=packages["@tauri-apps/cli"], rustc=output("rustc", "--version"))
    fixtures(work, apps, workload)
    return env, versions


def build(app, work, env, runs):
    project = work / app
    tools = work / "node_modules/.bin"
    if app == "capillary":
        command = [*SDK, "build", project]
        bundle = project / ".capillary/release/Counter.app"
    elif app == "electron":
        command = [tools / "electron-packager", project, "Counter", "--electron-version=" + ELECTRON,
                   "--app-bundle-id=dev.capillary.comparison.electron", "--overwrite",
                   "--download.cacheRoot=" + env["ELECTRON_CACHE"], "--out=" + str(work / "output")]
        bundle = work / "output/Counter-darwin-arm64/Counter.app"
    else:
        command = [tools / "tauri", "build", "--ci", "--bundles", "app", "--", "--locked"]
        bundle = project / "src-tauri/target/release/bundle/macos/Counter.app"
    timings = []
    for index in range(runs + 1):
        start = time.monotonic_ns()
        subprocess.run(command, cwd=project, env=env, check=True)
        elapsed = (time.monotonic_ns() - start) / 1e6
        if index:
            timings.append(round(elapsed, 2))
    executable = plistlib.loads((bundle / "Contents/Info.plist").read_bytes())["CFBundleExecutable"]
    # A framework often has several symlinks to the same binary and resources.
    size = sum(p.stat().st_size for p in bundle.rglob("*") if not p.is_symlink() and p.is_file())
    return bundle / "Contents/MacOS" / executable, {"installedBytes": size, "warmBuildMs": timings}


def processes():
    rows = output("ps", "-axww", "-o", "pid=,ppid=,comm=").splitlines()
    return {int(pid): (int(parent), Path(command).name)
            for pid, parent, command in (line.split(None, 2) for line in rows)}


@lru_cache(maxsize=1)
def virtual_mac():
    return sys.platform == "darwin" and "(Virtual)" in output("sysctl", "-n", "machdep.cpu.brand_string")


def helpers(app, pid, before):
    current = processes()
    if app == "electron":
        children = set()
        while True:
            found = {p for p, (parent, _) in current.items() if parent == pid or parent in children}
            if found == children:
                break
            children = found
        if not any("Renderer" in current[p][1] for p in children):
            raise RuntimeError("Missing Electron renderer")
    else:
        # WebKit XPC services are children of launchd. Require one new set
        # which also goes away with this app, or reject the measurement.
        expected = {"com.apple.WebKit." + name for name in ("WebContent", "GPU", "Networking")}
        children = {p for p in current.keys() - before.keys() if current[p][1] in expected}
        # Hosted Apple Silicon VMs use software rendering without a GPU XPC
        # service. Never omit an observed GPU, even if it predates the launch.
        gpu = "com.apple.WebKit.GPU"
        if len(children) == 2 and virtual_mac() and not any(name == gpu for _, name in current.values()):
            expected.remove(gpu)
        if len(children) != len(expected) or {current[p][1] for p in children} != expected:
            observed = sorted(name for pid, (_, name) in current.items()
                              if pid not in before and name.startswith("com.apple.WebKit."))
            raise AmbiguousHelpers(f"Ambiguous WebKit helpers {observed}. Close other launching apps and retry.")
    return {p: current[p][1] for p in sorted(children)}


def positive_duration(value):
    return type(value) in (float, int) and math.isfinite(value) and value > 0


def read_report(proc, workload="counter"):
    deadline = time.monotonic() + 20
    while select.select([proc.stdout], [], [], max(0, deadline - time.monotonic()))[0]:
        line = proc.stdout.readline()
        if not line:
            raise RuntimeError("App exited before reporting")
        if line.startswith(b"BENCH "):
            data = json.loads(line[6:])
            valid = ("error" not in data and data.get("calls") == 1000
                     and positive_duration(data.get("elapsedMs"))
                     and data.get("sustainedCalls") == 3000 and positive_duration(data.get("sustainedMs")))
            if workload == "ledger":
                valid = (valid and data.get("rows") == 1_000_000 and data.get("queryCalls") == 96
                         and positive_duration(data.get("queryElapsedMs"))
                         and positive_duration(data.get("maskedElapsedMs")))
            if not valid:
                raise RuntimeError(f"Renderer verification failed: {data}")
            return data
    raise RuntimeError("Timed out waiting for the app")


def bundle_pids(binary):
    # Launch Services owns the child. Match the full private bundle path,
    # never the shared executable name or an unrelated user's Counter.
    rows = output("ps", "-axww", "-o", "pid=,comm=").splitlines()
    return [int(pid) for pid, path in (row.split(None, 1) for row in rows) if path == str(binary)]


@contextmanager
def launch(command, work, env, workload):
    if workload == "counter":
        start = time.time_ns() // 1_000_000
        with subprocess.Popen(command, stdout=subprocess.PIPE, bufsize=0, env=env, cwd=work) as proc:
            try:
                yield proc, start
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
        return

    binary, *args = command
    with tempfile.TemporaryDirectory(dir=work) as tmp:
        pipe = Path(tmp) / "stdout"
        os.mkfifo(pipe)
        with os.fdopen(os.open(pipe, os.O_RDWR), "rb", buffering=0) as stdout:
            # -g asks Launch Services to preserve the foreground application.
            cmd = ["open", "-g", "-n", "--stdout", pipe, "--env", "ELECTRON_RUN_AS_NODE=",
                   "--env", "HOME=" + str(work), "--env", "CFFIXED_USER_HOME=" + str(work),
                   binary.parents[2]]
            if args:
                cmd.extend(["--args", *args])
            start = time.time_ns() // 1_000_000
            subprocess.run(cmd, check=True, timeout=10, env=env, cwd=work)
            deadline = time.monotonic() + 5
            while not (pids := bundle_pids(binary)) and time.monotonic() < deadline:
                time.sleep(0.05)
            if len(pids) != 1:
                raise RuntimeError(f"Expected one host at {binary}, found {pids}")
            pid = pids[0]
            try:
                yield SimpleNamespace(pid=pid, stdout=stdout), start
            finally:
                if pid in bundle_pids(binary):
                    os.kill(pid, signal.SIGTERM)
                    deadline = time.monotonic() + 3
                    while pid in bundle_pids(binary):
                        if time.monotonic() >= deadline:
                            os.kill(pid, signal.SIGKILL)
                            break
                        time.sleep(0.05)


def resource_usage(snapshot, children):
    counters = [tuple(map(int, line.split())) for line in snapshot.splitlines()]
    if len(counters) != 1 + len(children) or any(
            len(row) != 3 or row[0] <= 0 or row[1] <= 0 or row[2] < 0 for row in counters):
        raise RuntimeError("Incomplete process resource snapshot")
    sizes, cpu, energy = zip(*counters)
    # Zero can mean the kernel does not expose energy for this process.
    return {"hostBytes": sizes[0], "totalBytes": sum(sizes),
            "helpers": list(zip(children.values(), sizes[1:])),
            "cpuMs": sum(cpu) / 1e6, "energyJ": sum(energy) / 1e9 if all(energy) else None}


def power_state():
    try:
        reading = output("pmset", "-g", "batt", timeout=5)
    except (OSError, subprocess.SubprocessError):
        return None
    source = re.search(r"drawing from '([^']+)'", reading)
    level = re.search(r"InternalBattery-.*?(\d+)%", reading)
    return {"source": source[1] if source else None, "batteryPercent": int(level[1]) if level else None}


def sample(app, binary, work, env, workload="counter"):
    command = [binary]
    if app == "electron":
        command.append("--user-data-dir=" + str(work / "profile"))
    if workload == "counter-background" and app in ("electron", "tauri"):
        command.append("--background")
    before = processes()
    with launch(command, work, env, workload) as (proc, start):
        report = read_report(proc, workload)
        ready = report["readyEpochMs"] - start
        if not 0 < ready <= time.time_ns() // 1_000_000 - start:
            raise RuntimeError("Inconsistent launch timestamps")
        time.sleep(1)
        children = helpers(app, proc.pid, before)
        snapshot = output(work / "footprint", str(proc.pid), *map(str, children))
        usage = resource_usage(snapshot, children)
    for _ in range(20):
        time.sleep(0.1)
        if not children.keys() & processes().keys():
            break
    else:
        raise AmbiguousHelpers("Helper processes outlived the app. Cannot verify memory attribution.")
    row = {"readyMs": ready, "roundTripUs": round(report["elapsedMs"] * 1000 / report["calls"], 3),
           "sustainedUs": round(report["sustainedMs"] * 1000 / report["sustainedCalls"], 3),
           **usage}
    if workload == "ledger":
        row["maskedUs"] = round(report["maskedElapsedMs"] * 1000 / report["queryCalls"], 3)
        row["queryUs"] = round(report["queryElapsedMs"] * 1000 / report["queryCalls"], 3)
    return row


def verified_sample(app, binary, work, env, workload="counter"):
    # Repeat the entire launch on attribution conflicts only. Never filter by latency.
    for attempt in range(4):
        try:
            row = sample(app, binary, work, env, workload)
            row["discardedLaunches"] = attempt
            return row
        except AmbiguousHelpers as error:
            if attempt == 3:
                raise
            print(app, error, "Retrying the entire launch.", flush=True)
            time.sleep(1)


def stats(values):
    return {"median": statistics.median(values), "min": min(values), "max": max(values)}


METRICS = ("readyMs", "roundTripUs", "sustainedUs", "hostBytes", "totalBytes", "cpuMs")
LEDGER_METRICS = (*METRICS, "queryUs", "maskedUs")


def summarize(result, workload):
    metrics = LEDGER_METRICS if workload == "ledger" else METRICS
    summary = {key: stats([row[key] for row in result["samples"]]) for key in metrics}
    energy = [row["energyJ"] for row in result["samples"]]
    summary["energyJ"] = stats(energy) if all(energy) else None
    summary.update(warmBuildMs=stats(result["warmBuildMs"]), installedBytes=result["installedBytes"])
    return summary


def compare(work, apps, runs, builds, env, versions, workload="counter"):
    binaries, results = {}, {}
    for app in apps:
        binaries[app], results[app] = build(app, work, env, builds)
    for app in apps:
        results[app]["warmup"] = verified_sample(app, binaries[app], work, env, workload)
        results[app]["samples"] = []
    start_power = power_state()
    for index in range(runs):
        offset = index % len(apps)
        for app in apps[offset:] + apps[:offset]:
            row = verified_sample(app, binaries[app], work, env, workload)
            results[app]["samples"].append(row)
            print(index + 1, app, row, flush=True)
    end_power = power_state()
    for app, result in results.items():
        result["summary"] = summarize(result, workload)
        print(app, json.dumps(result["summary"], indent=2))
    metadata = {"workload": workload} if workload != "counter" else {}
    return {**metadata, "schemaVersion": 1, "date": time.strftime("%Y-%m-%d"), "macOS": platform.mac_ver()[0],
            "power": {"start": start_power, "end": end_power},
            "architecture": platform.machine(), "commit": os.getenv("GITHUB_SHA"),
            "build": output("sw_vers", "-buildVersion"), "cpu": output("sysctl", "-n", "machdep.cpu.brand_string"),
            "memoryBytes": int(output("sysctl", "-n", "hw.memsize")), "versions": versions, "results": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workload", choices=("counter", "counter-background", "ledger"), default="counter",
                        help="direct counter, or a counter or million-row ledger launched via macOS open -g")
    parser.add_argument("--only", choices=APPS, help="build and run just this framework")
    parser.add_argument("--runs", type=int, default=10, help="launches per app after one warmup")
    parser.add_argument("--builds", type=int, default=3, help="warm builds after the initial build")
    parser.add_argument("--output", type=Path, help="JSON destination (defaults to build/)")
    parser.add_argument("--cache-dir", type=Path, help="reuse npm, Electron and Cargo downloads in this directory")
    args = parser.parse_args()
    if sys.platform != "darwin" or platform.machine() != "arm64":
        parser.error("Requires an Apple Silicon Mac with a graphical desktop")
    if min(args.runs, args.builds) < 1:
        parser.error("--runs and --builds must be positive")
    apps = (args.only,) if args.only else APPS
    prefix = "comparison-" if args.workload == "counter" else f"comparison-{args.workload}-"
    dest = args.output or ROOT / "build" / (prefix + (args.only or "all") + ".json")
    with tempfile.TemporaryDirectory(prefix="counter-comparison-") as tmp:
        work = Path(tmp).resolve()
        env, versions = prepare(work, apps, args.workload, args.cache_dir.resolve() if args.cache_dir else None)
        data = compare(work, apps, args.runs, args.builds, env, versions, args.workload)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(data, indent=2) + "\n")
    print("Saved", dest)


if __name__ == "__main__":
    main()
