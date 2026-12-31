#!/usr/bin/env python3
"""Exercise the Trace webview and measure its native host on disposable POSIX files."""
import argparse
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import cli

MIB = 1024 ** 2
SPLIT = b"BOUNDARY"
END = b"FINAL-EVENT"
LINE = b"14:27:00.000  INFO   gateway    GET /api/items    200   12 ms   \n"


def fixture(path, length, sparse):
    # The sentinel crosses a 2 MiB search boundary. Write full records at both
    # ends of a sparse file so the viewer starts on representative text.
    block = (LINE * (MIB // len(LINE) + 1))[:MIB]
    with path.open("wb") as output:
        if sparse:
            output.seek(length - MIB)
            output.write(block)
        else:
            for _ in range(length // MIB):
                output.write(block)
        output.seek(0)
        output.write(b"HEAD\n<img src=x onerror=alert(1)>\ninvalid:\xff\n")
        output.seek(2 * MIB - 4)
        output.write(SPLIT)
        output.seek(length - len(END) - 1)
        output.write(b"\n" + END)


def exercise(exe, folder, path, mode):
    source = (ROOT / "tests/trace_benchmark.js").read_text(encoding="utf-8")
    script = folder / "smoke.js"
    script.write_text(f'const mode = "{mode}", length = {path.stat().st_size};\n' + source, encoding="utf-8")
    env = dict(os.environ, CAP_TEST_DIR=str(folder), CAP_TEST_WINDOW="main",
               CAP_TEST_SCRIPT=str(script), CAP_TRACE_LOG=str(path))
    report = folder / "result.json"
    if report.exists():
        report.unlink()
    start = time.monotonic()
    step = -1
    with subprocess.Popen([exe], env=env) as app:
        try:
            while True:
                pid, status, usage = os.wait4(app.pid, os.WNOHANG)
                if pid:
                    app.returncode = os.waitstatus_to_exitcode(status)
                    if app.returncode:
                        raise RuntimeError(f"{mode} host exited with {app.returncode}")
                    break
                elapsed = time.monotonic() - start
                if elapsed > 120:
                    raise TimeoutError(mode)
                if mode == "follow" and int(elapsed * 4) > step:
                    step = int(elapsed * 4)
                    phase = step % 24
                    if phase == 10:
                        path.rename(folder / "previous.log")
                        path.write_bytes(b"ROTATED\n")
                    elif phase == 17:
                        path.write_bytes(b"SHORT\n")
                    elif phase < 10:
                        with path.open("ab") as f:
                            f.write(f"APPENDED {step}\n".encode())
                time.sleep(.05)
        finally:
            if app.returncode is None:
                app.kill()
    data = json.loads(report.read_text(encoding="utf-8"))
    rss = usage.ru_maxrss / (MIB if sys.platform == "darwin" else 1024)
    return dict(data["result"], mode=mode, hostPeakMiB=round(rss, 2), readyMs=round(data["readyMs"], 2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gib", type=int, default=5, choices=range(5, 17), help="sparse fixture GiB")
    args = parser.parse_args()
    if not hasattr(os, "wait4"):
        parser.error("This host RSS benchmark needs POSIX wait4.")
    _, exe = cli.build(ROOT / "examples/trace", "smoke")
    print(json.dumps({"os": platform.platform(), "blood": cli.run(cli.blood(), "--version", capture=True).strip()}))
    with tempfile.TemporaryDirectory(prefix="capillary-trace-") as temp:
        folder = Path(temp).resolve()
        path = folder / "fixture.log"
        for mode, length in (("dense", 64 * MIB), ("sparse", args.gib * 1024 * MIB), ("follow", 0)):
            if length:
                fixture(path, length, mode == "sparse")
            else:
                path.write_bytes(b"INIT\n")
            result = exercise(exe, folder, path, mode)
            print(json.dumps(result, sort_keys=True), flush=True)
            if result["hostPeakMiB"] > 256:
                raise RuntimeError("Trace native host exceeded the 256 MiB smoke budget")


if __name__ == "__main__":
    main()
