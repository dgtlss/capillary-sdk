#!/usr/bin/env python3
"""Exercise an SDK checkout, including the documented project and release workflows."""
from pathlib import Path
import argparse
import filecmp
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

import cli

ROOT = cli.ROOT
CLI = [sys.executable, "-X", "utf8", ROOT / "capillary"]


def run(*args):
    print("+", *args, flush=True)
    subprocess.run(args, check=True, cwd=ROOT)


def files(root):
    return {path.relative_to(root) for path in root.rglob("*") if path.is_file()}


def verify_release(project, *, launch=False):
    """Unpack the newly generated archive separately and run its native entry point."""
    declarations = json.loads(cli.run(*CLI, "inspect", project, "--json", capture=True))
    run(*CLI, "package", project)
    release = project / ".capillary/release"
    name = cli.config_for(project)["name"]
    mac = cli.SYSTEM == "macos"
    original = release / (name + ".app" if mac else name)
    archive, = release.glob("*.tar.gz" if cli.SYSTEM == "linux" else "*.zip")
    with tempfile.TemporaryDirectory(prefix="capillary-extract-") as tmp:
        if mac:
            # ditto consumes metadata entries that other ZIP readers would
            # materialize as unsigned files inside the bundle.
            with zipfile.ZipFile(archive) as package:
                entries = [item.filename for item in package.infolist() if not item.is_dir()]
                expected = [(Path(original.name) / path).as_posix() for path in files(original)]
                if sorted(entries) != sorted(expected):
                    raise RuntimeError("ZIP file list differs from the signed application")
            run("ditto", "-x", "-k", archive, tmp)
        elif cli.SYSTEM == "windows":
            with zipfile.ZipFile(archive) as package:
                package.extractall(tmp)
        else:
            run("tar", "-xzf", archive, "-C", tmp)
        unpacked = Path(tmp).resolve() / original.name
        if files(original) != files(unpacked) or any(
            not filecmp.cmp(original / path, unpacked / path, shallow=False) for path in files(original)
        ):
            raise RuntimeError("Archive contents differ from the application directory")
        if mac:
            run("codesign", "--verify", "--strict", unpacked)
        exe = cli.binary(unpacked, name)
        spec = json.loads(cli.run(exe, "--capillary-describe", capture=True))
        if spec != declarations:
            raise RuntimeError("Packaged windows or permissions differ from capillary inspect")
        if spec["windows"][0]["title"] != name:
            raise RuntimeError("Scaffolded title did not reach the packaged application")
        code = exe.read_bytes()
        for hook in (b"CAP_DEV_ROOT", b"CAP_TEST_SCRIPT", b"capillaryTest", b"!uncaught"):
            if hook in code or hook.decode().encode("utf-16-le") in code:
                raise RuntimeError(f"Release contains a development hook: {hook!r}")
        resources = unpacked / ("Contents/Resources" if mac else "resources")
        expected_bridge = (ROOT / "renderer/bridge.js").read_text(encoding="utf-8")
        if cli.SYSTEM == "windows":
            transport = (ROOT / "native/windows/transport.js").read_text(encoding="utf-8")
            expected_bridge = "((metadata) => {\n" + transport + "\n" + expected_bridge + "\n(metadata);\n})"
            if not (unpacked / "Capillary.dll").is_file() or not (resources / "NOTICES.txt").is_file():
                raise RuntimeError("Missing Windows DLL or license notices")
            if set(unpacked.iterdir()) != {exe, unpacked / "Capillary.dll", resources}:
                raise RuntimeError("Unexpected files in the Windows application folder")
        if (resources / "bridge.js").read_text(encoding="utf-8") != expected_bridge:
            raise RuntimeError("Release must only include the production renderer bridge")
        if launch:
            output = Path(tmp) / "result.json"
            # The release must ignore test and development overrides.
            env = dict(os.environ, PROBE_OUTPUT=str(output), CAP_DEV_ROOT=str(Path(tmp) / "missing"),
                       CAP_TEST_DIR=tmp, CAP_TEST_SCRIPT=str(Path(tmp) / "missing.js"), CAP_TEST_WINDOW="main")
            subprocess.run([exe], env=env, cwd=tmp, check=True, timeout=30)
            expected = {"status": "ready", "platform": cli.SYSTEM, "id": cli.config_for(project)["id"],
                        "local": True, "isolated": True}
            if not output.is_file() or json.loads(output.read_text()) != expected:
                raise RuntimeError("The release failed its startup or shutdown checks")
    print("Verified archive", archive.name, flush=True)


def verify_launch():
    with tempfile.TemporaryDirectory(prefix="capillary-launch-") as tmp:
        project = Path(tmp) / "Launch Probe"
        run(*CLI, "new", project, "--id", "dev.capillary.verify.launch")
        shutil.copyfile(ROOT / "tests/launch/main.blood", project / "src/main.blood")
        shutil.copyfile(ROOT / "tests/launch/main.js", project / "web/main.js")
        verify_release(project, launch=True)


def verify_core():
    if cli.SYSTEM == "windows":
        run(sys.executable, "tools/check_windows.py")
    else:
        run(ROOT / "tools/check-core.sh")
    if cli.SYSTEM == "macos":
        run(ROOT / "tests/macos-desktop.sh")
        run(ROOT / "tests/macos-hybrid.sh")
        run(ROOT / "tests/services-mac.sh")
    run(sys.executable, "tests/dev.py")
    run(sys.executable, "tests/live_blood.py")
    run(sys.executable, "tests/create_dev.py")
    run(sys.executable, "tests/buffer_live.py")
    run(sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "*_test.py")
    run(sys.executable, "-m", "unittest", "discover", "-s", "studio/tests")
    run(sys.executable, "-m", "unittest", "discover", "-s", "server", "-p", "test_*.py")
    run(sys.executable, "tests/docs.py")
    if shutil.which("node"):
        run("node", "--test", *sorted((ROOT / "tests").glob("*.test.mjs")))
    else:
        print("Node absent. Skipping standalone JS tests. Real webview tests still run.", flush=True)
    if shutil.which("tsc"):
        # Check independently so the opt-in interfaces do not affect the default API.
        for test in sorted((ROOT / "tests/types").glob("*.ts")):
            run(shutil.which("tsc"), "--strict", "--noEmit", "--target", "ES2022", "--module", "esnext",
                "--lib", "ES2022,DOM", test)
    else:
        print("TypeScript absent. Skipping declaration checks.", flush=True)
    run(sys.executable, "tests/diagnostics.py")
    run(sys.executable, "tests/tutorial.py")


def verify_desktop():
    run(sys.executable, "tests/tasks_smoke.py")
    run(sys.executable, "tests/ui_workspace.py")
    run(sys.executable, "tests/ui_catalog.py")
    run(*CLI, "smoke", "examples/native", "--timeout", "60")
    if cli.SYSTEM == "macos":
        for example in ("editor", "database"):
            run(*CLI, "smoke", f"examples/{example}", "--timeout", "60")
    run(*CLI, "smoke", "examples/search", "--timeout", "45")
    with tempfile.TemporaryDirectory() as directory:
        log = Path(directory) / "sample file.log"
        log.write_text("One record\n", encoding="utf-8")
        run(*CLI, "smoke", "examples/trace", "--log", log, "--script", "tests/trace-file.js")
    run(*CLI, "smoke", "tests/desktop")
    run(*CLI, "smoke", "tests/engines", "--timeout", "45")
    run(*CLI, "smoke", "tests/scalars")
    run(*CLI, "smoke", "examples/pulse")
    run(*CLI, "smoke", "examples/torrent", "--timeout", "60")
    for example in ("plain", "buffers", "compute", "dataset", "trace"):
        run(*CLI, "smoke", f"examples/{example}", "--timeout", "45")
    run(*CLI, "smoke", "examples/scene", "--script", "tests/scene.js", "--timeout", "60")
    run(*CLI, "smoke", "examples/ledger", "--minimum", "--appearance", "dark")
    if cli.SYSTEM == "linux":
        run(ROOT / "tests/linux-hybrid.sh")
    else:
        run(*CLI, "smoke", "tests/hybrid")


def verify_packages():
    with tempfile.TemporaryDirectory(prefix="capillary-verify-") as tmp:
        templates = [("counter", "Test Counter"), ("pace", "Test Pace"), ("ink", "Test Studio")]
        if cli.SYSTEM != "linux":
            run(*CLI, "smoke", "tests/services")
            templates.append(("notes", "Test Notes"))
        for template, name in templates:
            app = Path(tmp) / name
            run(*CLI, "new", app, "--template", template, "--id", f"dev.capillary.verify.{template}")
            run(*CLI, "test", app)
            run(*CLI, "smoke", app, "--appearance", "light", "--minimum")
            if template == "counter":
                run(*CLI, "smoke", app, "--script", "tests/trust.js")
            elif template == "ink":
                run(*CLI, "smoke", app, "--script", app / "tests/storage.js")
                run(*CLI, "smoke", app, "--script", app / "tests/dialogs.js")
                snapshot = Path(tmp) / "contrast.png"
                run(*CLI, "smoke", app, "--window", "contrast", "--script", app / "tests/contrast.js",
                    "--minimum", "--appearance", "dark", "--snapshot", snapshot)
                if not snapshot.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"):
                    raise RuntimeError("Expected a PNG from the inspector")
            verify_release(app)
    verify_launch()
    run(*CLI, "studio", "examples/ink", "--smoke", "--appearance", "dark", "--minimum")


def main():
    groups = {"core": verify_core, "desktop": verify_desktop, "packages": verify_packages}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--group", choices=groups, help="run a subset in CI (default runs all)")
    args = parser.parse_args()
    run(*CLI, "doctor")
    for name, verify in groups.items():
        if args.group in (None, name):
            verify()
    print("Capillary verification passed on", cli.SYSTEM, args.group or "all groups")


if __name__ == "__main__":
    main()
