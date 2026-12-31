"""Build and exercise the widget-only host. No frontend, web SDK or renderer assets."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

import native_cache


def verify_platform(system, problem):
    if system == "linux":
        if not shutil.which("pkg-config") or subprocess.call(["pkg-config", "--exists", "gtk+-3.0 >= 3.24"]):
            raise problem("Install pkg-config and libgtk-3-dev (GTK 3.24+).")
        if not shutil.which("clang++") or subprocess.run(
                ["clang++", "-std=c++17", "-E", "-xc++", "-include", "nlohmann/json.hpp", "-"],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
            raise problem("Install clang++, the C++ standard library and nlohmann-json3-dev.")


def validate(spec, problem):
    for window in spec["windows"]:
        if window.get("commands") or window.get("permissions"):
            raise problem(f"Native window {window['id']} cannot declare web commands or permissions. Use .Control.")
        if not any(window.get(group) for group in ("controls", "toolbar", "sidebar", "settings")):
            raise problem(f"Native window {window['id']} needs at least one control.")


def _windows(run, native, work, exe, defines, host_opt):
    # Fetch just the pinned JSON header. The regular dependency installer also downloads a browser SDK.
    import windows_deps
    cache = Path(os.environ.get("CAPILLARY_CACHE") or
                 Path(os.environ["LOCALAPPDATA"]) / "Capillary/Cache").resolve()
    include = cache / ("json-" + windows_deps.JSON)
    if not (include / "json.hpp").is_file():
        include.mkdir(exist_ok=True, parents=True)
        with tempfile.TemporaryDirectory(dir=include) as tmp:
            header = Path(tmp) / "json.hpp"
            windows_deps.download(windows_deps.JSON_URL, header, windows_deps.JSON_HASH)
            header.replace(include / "json.hpp")
    flags = ["/nologo", "/c", host_opt, "/MT", "/utf-8", "/DUNICODE", "/D_UNICODE", "/DNOMINMAX",
             "/D_CRT_SECURE_NO_WARNINGS", *defines, "/I", native, "/I", work, "/I", include]
    run("cl.exe", *flags, "/std:c17", native / "runtime.c", cwd=work)
    run("cl.exe", *flags, "/std:c++17", "/EHsc", "/Gy", native / "plain/windows.cpp",
        native / "windows/files.cpp", cwd=work)
    icon = exe.parent.parent / "App.res"
    run("lld-link.exe", "/MACHINE:X64", "/SUBSYSTEM:WINDOWS", "/ENTRY:mainCRTStartup",
        "/OPT:REF", "/OPT:ICF", "/MANIFEST:EMBED", f"/MANIFESTINPUT:{native / 'windows/app.manifest'}",
        f"/OUT:{exe}", "runtime.obj", "windows.obj", "files.obj", "Capillary.lib", "user32.lib", "gdi32.lib",
        "kernel32.lib", "comctl32.lib", *([icon] if icon.exists() else []), cwd=work)
    shutil.copyfile(work / "Capillary.dll", exe.parent / "Capillary.dll")


def compile_host(run, native, work, exe, mode, *, host_opt):
    defines = [f"-DCAP_DEV={int(mode == 'dev')}", f"-DCAP_TEST={int(mode == 'smoke')}"]
    if sys.platform == "win32":
        _windows(run, native, work, exe, defines, host_opt)
    else:
        flags = [host_opt, "-Wall", "-Werror", "-I", native, "-I", work, *defines]
        mac = sys.platform == "darwin"
        if mac:
            flags += ["-fobjc-arc", "-mmacosx-version-min=15"]
            sources = [native / "runtime.c", native / "plain/macos.m"]
            objects = None if os.getenv("CAPILLARY_NO_CACHE") else native_cache.objects(run, work, sources, flags)
            run("clang", *flags, *(objects or sources), work / "libCapillary.a", "-Wl,-dead_strip",
                "-framework", "AppKit", "-o", exe)
        else:
            gtk = shlex.split(run("pkg-config", "--cflags", "--libs", "gtk+-3.0", capture=True))
            run("clang", *flags, "-c", native / "runtime.c", "-o", work / "runtime.o")
            run("clang++", *flags, "-std=c++17", "-ffunction-sections", "-fdata-sections",
                native / "plain/linux.cpp", work / "runtime.o", work / "libCapillary.a", *gtk,
                "-lpthread", "-lm", "-Wl,--gc-sections", "-o", exe)
        if mode == "release":
            run("strip", "-x" if mac else "--strip-unneeded", exe)
    if sys.platform != "darwin":
        shutil.copyfile(native / "plain/NOTICES.txt", exe.parent / "resources/NOTICES.txt")


def _steps(path, window, problem):
    steps = json.loads(path.read_text(encoding="utf-8")) if path else [{}]
    if not isinstance(steps, list) or not 1 <= len(steps) <= 128:
        raise problem("Native smoke expects a JSON array of 1–128 steps.")
    controls = {c["id"]: c for group in ("toolbar", "sidebar", "controls", "settings") for c in window[group]}
    for index, step in enumerate(steps, 1):
        error = f"Invalid native smoke step {index}"
        if not isinstance(step, dict) or step.keys() - {"control", "value", "key", "expect"}:
            raise problem(error)
        expected = step.get("expect", {})
        if not isinstance(expected, dict) or any(k not in controls or not isinstance(v, str) for k, v in expected.items()):
            raise problem(f"{error}. Check expected IDs and string values.")
        if not {"control", "value", "key"}.intersection(step):
            continue
        name = step.get("control")
        control = controls.get(name) if isinstance(name, str) else None
        if not control or not control["enabled"] or control["kind"] in ("label", "progress", "heading", "memo"):
            raise problem(f"{error}. Unknown or disabled input {name!r}.")
        kind = control["kind"]
        if "key" in step:
            slider = kind == "slider" and step["key"] in ("left", "right")
            submit = kind in ("text", "search", "list") and control.get("submit") and step["key"] == "enter"
            if "value" in step or not (slider or submit):
                raise problem(f"{error}. Use a slider arrow or enter on a control with submit, without a value.")
            continue
        value = step.setdefault("value", "") if kind == "button" else step.get("value")
        choices = control["items"] if kind in ("select", "dropdown", "list") else {
            "button": [""], "toggle": ["true", "false"]}.get(kind)
        if (not isinstance(value, str) or len(value.encode()) > 4096 or "\0" in value or "\r" in value
                or (kind != "editor" and "\n" in value)
                or (kind == "slider" and not re.fullmatch(r"0|[1-9][0-9]?|100", value))
                or (choices is not None and value not in choices)):
            raise problem(f"{error}. Invalid value for {name}.")
    return steps


def smoke(run, exe, args, problem, project=None):
    spec = json.loads(run(exe, "--capillary-describe", capture=True))
    target = args.window or next(w["id"] for w in spec["windows"] if w["visible"])
    window = next((w for w in spec["windows"] if w["id"] == target), None)
    if not window:
        raise problem(f"Unknown test window: {target}")
    if sys.platform != "darwin" and (args.appearance or args.snapshot):
        raise problem("Native appearance and PNG capture require macOS.")
    if args.snapshot:
        args.snapshot.parent.mkdir(parents=True, exist_ok=True)
    path = args.script
    if not path and project and not args.window and (project / "tests/smoke.json").is_file():
        path = project / "tests/smoke.json"
    steps = _steps(path, window, problem)
    reports = []
    for _ in range(args.repeat):
        with tempfile.TemporaryDirectory(prefix="capillary-native-") as tmp:
            root = Path(tmp)
            (root / "steps.json").write_text(json.dumps(steps), encoding="utf-8")
            env = dict(os.environ, CAP_TEST_DIR=tmp, CAP_TEST_WINDOW=target,
                       CAP_TEST_APPEARANCE=args.appearance or "", CAP_TEST_MINIMUM=str(int(args.minimum)),
                       CAP_TEST_SNAPSHOT=str(args.snapshot.absolute()) if args.snapshot else "")
            run(exe, env=env, timeout=args.timeout)
            result = root / "result.json"
            if not result.is_file():
                raise problem("App closed before the native smoke test finished.")
            payload = json.loads(result.read_text(encoding="utf-8"))
            states = payload["states"]
            if len(states) != len(steps):
                raise problem("Incomplete native smoke results.")
            for index, (step, state) in enumerate(zip(steps, states), 1):
                for name, value in step.get("expect", {}).items():
                    if state.get(name) != value:
                        raise problem(f"Step {index}, {name}: expected {value!r}, got {state.get(name)!r}.")
            reports.append(dict(renderer="native", window=target, readyMs=payload["readyMs"],
                                steps=len(steps), result=states[-1]))
            print(json.dumps(reports[-1], ensure_ascii=False))
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(reports, indent=2) + "\n", encoding="utf-8")
    print(f"Smoke passed ({len(reports)} run(s)).")
