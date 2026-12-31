"""Prove that a loaded page with a broken renderer cannot pass smoke tests."""
import subprocess
import tempfile
import sys
from pathlib import Path

CLI = [sys.executable, "-X", "utf8", Path(__file__).resolve().parents[1] / "capillary"]


def main():
    with tempfile.TemporaryDirectory(prefix="capillary-diagnostics-") as tmp:
        app = Path(tmp) / "Console"
        subprocess.run([*CLI, "new", app], check=True)
        (app / "tests/smoke.js").unlink()  # Exercise the default readiness check.
        for source, expected in [
            ('throw new Error("script failed");', "script failed"),
            ('Promise.reject(new Error("rejected"));', "Unhandled promise rejection"),
            (None, "Could not load script"),
            ("", "Could not load stylesheet"),
        ]:
            script = app / "web/main.js"
            if source is None:
                script.unlink()
            else:
                script.write_text('console.info("boot", 12);\n' + source)
                if not source:
                    (app / "web/style.css").unlink()
            run = subprocess.run([*CLI, "smoke", app], capture_output=True, text=True, timeout=60)
            if not run.returncode or "[main] uncaught" not in run.stderr or expected not in run.stderr:
                raise RuntimeError(f"Expected {expected}. Received {run.stdout} {run.stderr}")
            if source and "[main] info boot 12" not in run.stderr:
                raise RuntimeError("Missing console diagnostics")
            print(f"Correctly rejected a broken renderer: {expected}")


if __name__ == "__main__":
    main()
