"""Alternate two Counter smoke executables to measure navigation and ordered batches."""
import argparse
import json
import os
from pathlib import Path
import statistics
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def sample(executable, script):
    with tempfile.TemporaryDirectory(prefix="capillary-batch-") as tmp:
        body = Path(tmp) / "smoke.js"
        body.write_text(script, encoding="utf-8")
        env = dict(os.environ, CAP_TEST_DIR=tmp, CAP_TEST_WINDOW="main", CAP_TEST_SCRIPT=str(body))
        subprocess.run([executable], env=env, timeout=30, check=True)
        return json.loads((Path(tmp) / "result.json").read_text(encoding="utf-8"))


def summarize(rows):
    warmup, *samples = rows
    medians = {key: statistics.median(row["result"][key] for row in samples)
               for key in samples[0]["result"]}
    medians["readyMs"] = statistics.median(row["readyMs"] for row in samples)
    return {"median": medians, "warmup": warmup, "samples": samples}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--runs", type=int, default=15, help="pairs after one excluded warmup pair")
    parser.add_argument("--navigation-only", action="store_true", help="exit after navigation without timing IPC")
    parser.add_argument("--output", type=Path, help="save all samples, including warmups")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be positive")
    executables = {"before": args.before.resolve(strict=True), "after": args.after.resolve(strict=True)}
    script = (ROOT / "tests/driver.js").read_text(encoding="utf-8") + "\n"
    if args.navigation_only:
        script += "return {};"
    else:
        script += (ROOT / "tests/batch-throughput.js").read_text(encoding="utf-8")
    rows = {name: [] for name in executables}
    for i in range(args.runs + 1):
        for name in (executables if i % 2 else reversed(executables)):
            rows[name].append(sample(executables[name], script))
    results = {name: summarize(samples) for name, samples in rows.items()}
    output = args.output or ROOT / "build" / ("navigation-pairs.json" if args.navigation_only else "batch-pairs.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    for name, data in results.items():
        print(name, data["median"])
    print("Saved", output)


if __name__ == "__main__":
    main()
