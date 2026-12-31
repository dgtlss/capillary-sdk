"""Launch presets and bounded, project-local session history for Studio."""
import json
from pathlib import Path
import statistics
import tempfile

import cli
import diagnostics


PRESETS = {"": 3, "5": 5, "10": 10, "test-3": 3, "test-5": 5, "test-10": 10}
HISTORY_LIMIT = 12
TIMINGS = ("startupMs", "cpuMs", "elapsedMs", "peakMemoryBytes")


def workload(config):
    return "tests/smoke.json" if config.get("renderer") == "native" else "tests/smoke.js"


def arguments(root, session, value, config):
    if value not in PRESETS:
        raise ValueError("Unknown profiling preset.")
    args = ["profile", str(root), "--report", str(session / "profile.json"), "--repeat", str(PRESETS[value])]
    if value.startswith("test-"):
        script = cli.local(root, workload(config))
        if not script.is_file():
            raise ValueError(f"Missing {workload(config)}. Choose Startup or add the project smoke test.")
        args += ["--script", str(script)]
    return args


def numbers(row, keys):
    if not isinstance(row, dict):
        raise ValueError("Missing profile measurements.")
    result = {}
    for key in keys:
        value = row.get(key)
        if type(value) not in (int, float) or not 0 <= value <= 2**53 - 1:
            raise ValueError("Invalid profile measurement.")
        result[key] = value
    return result


def capture(path, state, config, number):
    """Rebuild the summary from measured samples. Never forward extra report fields."""
    if cli.linked(path) or not path.is_file() or path.stat().st_size > diagnostics.MAX_REPORT:
        raise ValueError("Missing or oversized profile report.")
    report = json.loads(path.read_text(encoding="utf-8"))
    scripted = state["detail"].startswith("test-")
    if (not isinstance(report, dict) or report.get("appId") != config["id"]
            or report.get("version") != config["version"] or report.get("platform") != state["platform"]
            or report.get("scripted") is not scripted or report.get("iterations") != 1
            or not isinstance(report.get("samples"), list) or len(report["samples"]) != PRESETS[state["detail"]]):
        raise ValueError("The profile report does not match this run.")
    metrics = numbers(report.get("metrics"), ["installedBytes"])
    samples = []
    for row in report["samples"]:
        sample = numbers(row, TIMINGS)
        if "phasesMs" in row:
            phases = numbers(row["phasesMs"], diagnostics.MAC_PHASES)
            if abs(sum(phases.values()) - sample["startupMs"]) > .01:
                raise ValueError("Inconsistent startup phases.")
            sample["phasesMs"] = phases
        samples.append(sample)
    for key in TIMINGS:
        aggregate = statistics.median if key == "startupMs" else max
        metrics[key] = aggregate(s[key] for s in samples)
    run = dict(schemaVersion=1, number=number, started=state["started"], sdkVersion=state["sdk"],
               platform=state["platform"], architecture=state["arch"], appId=config["id"],
               version=config["version"], renderer=config.get("renderer", "web"),
               releaseProfile=config.get("profile", cli.DEFAULT_PROFILE), scripted=scripted,
               iterations=1, metrics=metrics, samples=samples)
    if all("phasesMs" in s for s in samples):
        run["medianPhasesMs"] = {k: statistics.median(s["phasesMs"][k] for s in samples)
                                 for k in diagnostics.MAC_PHASES}
    return run


def export(folder, run):
    # The native picker supplies the directory. Create a private, exclusive file.
    data = json.dumps(run, indent=2, allow_nan=False) + "\n"
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=folder, delete=False,
                                     prefix=f"capillary-profile-{run['number']}-", suffix=".json") as out:
        out.write(data)
    return Path(out.name)
