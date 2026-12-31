#!/usr/bin/env python3
"""Measure the native boundary, serial renderer requests and packaged example sizes."""
import argparse
import json
import math
import platform
import statistics
import tempfile
import sys
from pathlib import Path

import cli

ROOT = cli.ROOT
CLI = [sys.executable, "-X", "utf8", ROOT / "capillary"]


def release_size(project):
    config = cli.config_for(project)
    app, app_binary = cli.build(project, archive=True)
    suffix = "tar.gz" if cli.SYSTEM == "linux" else "zip"
    arch = "x64" if cli.SYSTEM == "windows" else platform.machine()
    archive = app.parent / f"{config['name']}-{config['version']}-{cli.SYSTEM}-{arch}.{suffix}"
    return {
        "executableBytes": app_binary.stat().st_size,
        "installedBytes": sum(p.stat().st_size for p in app.rglob("*") if p.is_file()),
        "archiveBytes": archive.stat().st_size,
    }


def stats(values):
    if not values or any(type(x) not in (float, int) or not 0 < x < math.inf for x in values):
        raise ValueError("Expected positive finite measurements.")
    return {"median": statistics.median(values), "min": min(values), "max": max(values)}


TIMINGS = ("readyMs", "roundTripUs", "batchCommandUs", "nativeNs")


def limits(path):
    values = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(values, dict) or not values or values.keys() - {*TIMINGS, "installedBytes"}:
        raise ValueError("Expected a nonempty object of supported benchmark limits.")
    if any(type(x) not in (int, float) or not 0 < x < math.inf for x in values.values()):
        raise ValueError("Benchmark limits must be positive finite numbers.")
    return values


def regressions(summary, budget):
    measurements = {key: summary[key]["median"] for key in TIMINGS}
    measurements["installedBytes"] = summary["release"]["counter"]["installedBytes"]
    return [f"{key} measured {measurements[key]:g}, limit {limit:g}"
            for key, limit in budget.items() if not measurements[key] <= limit]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=10, help="measured samples, after one warmup")
    parser.add_argument("--output", type=Path, help="report path (default under build/)")
    parser.add_argument("--budget", type=Path, help="fail after saving results if any JSON limit is exceeded")
    args = parser.parse_args()
    try:
        budget = limits(args.budget) if args.budget else {}
    except (OSError, ValueError) as error:
        parser.error(str(error))
    if args.runs < 1:
        parser.error("--runs must be positive")
    cli.run(*CLI, "doctor")
    if cli.SYSTEM == "windows":
        cli.run(sys.executable, ROOT / "tools/check_windows.py")
    else:
        cli.run(ROOT / "tools/check-core.sh")
    test = ROOT / ("build/runtime-test.exe" if cli.SYSTEM == "windows" else "build/runtime-test")
    native = [json.loads(cli.run(test, "--json", capture=True))
              for _ in range(args.runs)]
    with tempfile.TemporaryDirectory(prefix="capillary-bench-") as tmp:
        path = Path(tmp) / "launches.json"
        cli.run(*CLI, "smoke", cli.DEFAULT, "--repeat", args.runs + 1,
                "--script", ROOT / "tests/benchmark.js", "--report", path)
        warmup, *web = json.loads(path.read_text())
    if len(web) != args.runs or any(r["result"]["calls"] != 1000 or r["result"]["batchSize"] != 32
                                     for r in [warmup, *web]):
        raise ValueError("Incomplete renderer benchmark.")
    summary = {
        "readyMs": stats([r["readyMs"] for r in web]),
        "roundTripUs": stats([r["result"]["roundTripUs"] for r in web]),
        "batchCommandUs": stats([r["result"]["batchCommandUs"] for r in web]),
        "nativeNs": stats([r["nsPerCall"] for r in native]),
        "release": {name: release_size(project) for name, project in cli.TEMPLATES.items()
                    if name in ("counter", "ink", "pace", "notes")},
    }
    failures = regressions(summary, budget)
    details = {
        "budget": budget, "regressions": failures,
        "capillary": cli.VERSION,
        "blood": cli.run(cli.blood(), "--version", capture=True).strip(),
        "os": platform.platform(),
        "compiler": cli.run("clang", "--version", capture=True).splitlines()[0],
        "summary": summary, "native": native, "warmup": warmup, "web": web,
    }
    report = args.output or ROOT / "build" / f"benchmark-{cli.SYSTEM}-{platform.machine()}.json"
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(details, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))
    print("Results and samples saved to", report)
    if failures:
        raise SystemExit("Performance budget exceeded\n" + "\n".join(failures))


if __name__ == "__main__":
    main()
