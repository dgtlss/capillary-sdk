"""Exercise the complete Studio profiler on the SDK's Counter template."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import launch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--minimum", action="store_true")
    parser.add_argument("--appearance", choices=("light", "dark"))
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="studio-profile-") as temp:
        session = Path(temp).resolve()
        project = launch.ROOT / "templates/basic"
        panel = launch.Studio(session, project)
        panel.write()

        def decide(message=None, *, exporting=False):
            if exporting and not message:
                return str(session / "exports")
            if (panel.root == project and message and message.startswith("Profile · ")
                    and str(project) in message and "3 isolated launches" in message):
                return "yes"
            raise AssertionError("Unexpected native request")

        (session / "exports").mkdir()
        command = [*launch.CLI, "smoke", launch.STUDIO, "--script", launch.STUDIO / "tests/profiler_smoke.js",
                   "--timeout", "240"]
        if args.minimum:
            command.append("--minimum")
        if args.appearance:
            command += ["--appearance", args.appearance]
        if args.snapshot:
            command += ["--snapshot", args.snapshot.absolute()]
        app = subprocess.Popen(command, env=dict(os.environ, CAP_STUDIO_SESSION=str(session)),
                               start_new_session=os.name != "nt")
        try:
            with patch("launch.dialog", side_effect=decide):
                while app.poll() is None:
                    panel.tick()
                    time.sleep(.05)
            if app.returncode or panel.job or len(panel.state["profiles"]) != 3:
                raise RuntimeError("Studio did not finish profiling")
            report, = (session / "exports").glob("*.json")
            current, scripted, first = panel.state["profiles"]
            assert json.loads(report.read_text(encoding="utf-8")) == first
            assert scripted["scripted"] and not current["scripted"] and not first["scripted"]
            assert first["appId"] == panel.state["project"]["config"]["id"]
        finally:
            if panel.job:
                launch.terminate(panel.job)
            launch.terminate(app)


if __name__ == "__main__":
    main()
