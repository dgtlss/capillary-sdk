"""Stage the optional Blood compute export and its bounded host pool."""
from pathlib import Path
import shutil

NATIVE = Path(__file__).resolve().parents[1] / "native"
# Manifest key -> (C suffix, default, maximum). Limits are inclusive.
LIMITS = {
    "workers": ("WORKERS", 4, 16),
    "maxThreads": ("MAX_THREADS", 4, 16),
    "maxMemoryBytes": ("MAX_MEMORY", 64 << 20, 9_007_199_254_740_991),
    "queue": ("QUEUE", 32, 128),
    "timeoutMs": ("TIMEOUT_MS", 30_000, 3_600_000),
    "maxInputBytes": ("MAX_INPUT", 1 << 20, 1 << 20),
    "maxWork": ("MAX_WORK", 10_000_000, 9_007_199_254_740_991),
}


def validate(config):
    spec = config.get("compute", {})
    if not isinstance(spec, dict) or spec.keys() - LIMITS.keys():
        raise ValueError(f"Expected compute to be an object with keys from {sorted(LIMITS)}.")
    for key, value in spec.items():
        maximum = LIMITS[key][2]
        if type(value) is not int or not 1 <= value <= maximum:
            raise ValueError(f"compute.{key} must be an integer from 1 to {maximum}.")


def flags(config):
    if "compute" not in config and "tasks" not in config:
        return []
    validate(config)
    spec = config.get("compute", {})
    extra = []
    if "tasks" in config:
        import tasks
        spec = tasks.limits(config)
        extra = ["-DCAP_TASKS=1", f"-DCAP_CUSTOM_COMPUTE={int('compute' in config)}",
                 f"-DCAP_TASK_CPU_MS={spec['cpuMs']}"]
    return ["-DCAP_COMPUTE=1", *extra] + [
        f"-DCAP_COMPUTE_{suffix}={spec.get(key, default)}"
        for key, (suffix, default, _) in LIMITS.items()
    ]


def stage(work, config):
    if "compute" not in config and "tasks" not in config:
        return
    bridge = work / "bridge"
    source = (NATIVE / "compute.blood").read_bytes()
    if "compute" not in config:
        # Tasks need the same progress monitor without referencing app.compute.
        source = source[:source.index(b'@export("cap_compute")')]
    with (bridge / "abi.blood").open("ab") as output:
        output.write(source)
    if "tasks" in config:
        import tasks
        tasks.stage(bridge)
    # Shared builds resolve foreign callbacks inside the Blood library.
    shutil.copyfile(NATIVE / "compute_callback.h", bridge / "compute_callback.h")
    with (bridge / "deliver.c").open("ab") as output:
        output.write(b'\n#include "compute_callback.h"\n')
