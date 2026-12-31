"""Opt-in search exports and renderer jobs on the existing compute pool."""
import json
from pathlib import Path

import compute

ROOT = Path(__file__).resolve().parents[1]
NAMES = {"indexFiles", "search", "sumBytes"}


def validate(config):
    if "tasks" not in config:
        return
    spec = config["tasks"]
    if not isinstance(spec, dict) or spec.keys() - compute.LIMITS.keys() - {"cpuMs"}:
        raise ValueError("Expected tasks to contain compute limits or cpuMs.")
    for name, value in spec.items():
        maximum = 3_600_000 if name == "cpuMs" else compute.LIMITS[name][2]
        if type(value) is not int or not 1 <= value <= maximum:
            raise ValueError(f"tasks.{name} must be an integer from 1 to {maximum}.")
        if name in config.get("compute", {}) and config["compute"][name] != value:
            raise ValueError(f"tasks.{name} and compute.{name} share one pool and must agree.")


def limits(config):
    validate(config)
    return {"workers": 8, "maxThreads": 8, "cpuMs": 30000, **config.get("compute", {}), **config["tasks"]}


def check_declarations(config, spec):
    if "tasks" not in config:
        return
    for window in spec["windows"]:
        grants = set(window.get("compute", []))
        if "compute" not in config and grants - NAMES:
            raise ValueError("Custom Window.compute jobs require a compute configuration.")
        if "sumBytes" in grants and not any(window["id"] in buf["windows"]
                                            for buf in config.get("buffers", {}).values()):
            raise ValueError("sumBytes requires a buffer granted to the same window.")


def engines(config):
    names = list(config.get("engines", []))
    if "tasks" in config and "search" not in names:
        names.append("search")
    return names


def stage(bridge):
    package = bridge / "package.blood"
    source = package.read_text(encoding="utf-8")
    package.write_text(source.replace('deps: [', 'deps: [Dep { name: "search" }, ', 1), encoding="utf-8")
    with (bridge / "abi.blood").open("ab") as output:
        output.write((ROOT / "native/tasks.blood").read_bytes())


def install_bridge(installer, config):
    if "tasks" not in config:
        return installer
    options = limits(config)
    defaults = {name: options.get(name, default) for name, (_, default, _) in compute.LIMITS.items()}
    code = (ROOT / "renderer/tasks.js").read_text(encoding="utf-8")
    return installer.replace("/* CAP_TASKS */", code.replace("/* TASK_LIMITS */", json.dumps(defaults)))
