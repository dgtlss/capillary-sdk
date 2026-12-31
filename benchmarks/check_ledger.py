#!/usr/bin/env python3
"""Verify the public run and enforce Capillary's release ceilings."""
import argparse
import json
from pathlib import Path

import compare


def check(data, budget):
    if (data["schemaVersion"] != 1 or data["workload"] != "ledger" or data["architecture"] != "arm64"
            or set(data["results"]) != set(compare.APPS)):
        raise ValueError("Expected a complete Apple Silicon Ledger comparison")
    if (not isinstance(budget, dict) or not budget
            or budget.keys() - {*compare.LEDGER_METRICS, "installedBytes", "warmBuildMs"}
            or not all(compare.positive_duration(value) for value in budget.values())):
        raise ValueError("Use supported metrics and positive finite limits")
    for app, result in data["results"].items():
        if (len(result["samples"]) != 15 or len(result["warmBuildMs"]) != 5
                or not all(map(compare.positive_duration, [result["installedBytes"], *result["warmBuildMs"]]))):
            raise ValueError(f"{app} requires 15 measured launches and 5 warm builds")
        for sample in [result["warmup"], *result["samples"]]:
            if (not all(compare.positive_duration(sample[key]) for key in compare.LEDGER_METRICS)
                    or (sample["energyJ"] is not None and not compare.positive_duration(sample["energyJ"]))
                    or not sample["helpers"]
                    or sample["totalBytes"] != sample["hostBytes"] + sum(n for _, n in sample["helpers"])):
                raise ValueError(f"Invalid {app} sample")
        if result["summary"] != compare.summarize(result, "ledger"):
            raise ValueError(f"{app} summary disagrees with raw samples")
    summary = data["results"]["capillary"]["summary"]
    failures = []
    for key, limit in budget.items():
        value = summary[key] if key == "installedBytes" else summary[key]["median"]
        if value > limit:
            failures.append(f"{key} measured {value:g}, limit {limit:g}")
    return failures


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    parser.add_argument("--budget", type=Path, default=compare.HERE / "budgets/macos-arm64-ledger.json")
    args = parser.parse_args()
    failures = check(json.loads(args.report.read_text()), json.loads(args.budget.read_text()))
    if failures:
        raise SystemExit("Ledger budget exceeded\n" + "\n".join(failures))
    print("Verified measurements and passed the Capillary Ledger budget.")
