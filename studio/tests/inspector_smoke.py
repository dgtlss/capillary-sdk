"""Install a bundled plugin and inspect a temporary project in the real Studio webview."""
import argparse
import os
from pathlib import Path
import shutil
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
    with tempfile.TemporaryDirectory(prefix="studio-inspector-") as folder:
        session = Path(folder).resolve()
        project = session / "Counter"
        shutil.copytree(launch.ROOT / "templates/basic", project, ignore=shutil.ignore_patterns(".capillary"))
        source = project / "src/main.blood"
        text = source.read_text(encoding="utf-8").replace('commands: ["read"', '''
            permissions: [.ClipboardWrite]
            toolbar: [capillary.Control { id: "copy", label: "Copy <svg>" }]
            commands: ["read"''')
        source.write_text(text, encoding="utf-8")
        panel = launch.Studio(session, project)
        panel.write()

        def decide(message):
            if panel.root == project and str(project) in message and (
                    message.startswith("Components · Counter ") or
                    (message.startswith("Pin @capillary/clipboard@") and "ClipboardRead" in message
                     and "ClipboardWrite" in message and "Bundled catalog" in message)):
                return "yes"
            raise AssertionError("Unexpected native request")

        command = [*launch.CLI, "smoke", launch.STUDIO, "--script", launch.STUDIO / "tests/inspector_smoke.js",
                   "--timeout", "90"]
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
            if app.returncode or panel.job or source.read_text(encoding="utf-8") != text:
                raise RuntimeError("Studio inspection failed")
            assert panel.state["project"]["plugins"]["verified"]
        finally:
            if panel.job:
                launch.terminate(panel.job)
            launch.terminate(app)


if __name__ == "__main__":
    main()
