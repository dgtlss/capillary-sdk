"""Check real Studio navigation and static scans with private, in-memory window and plugin fixtures."""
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
    with tempfile.TemporaryDirectory(prefix="studio-security-") as folder:
        session = Path(folder).resolve()
        project = session / "Counter"
        shutil.copytree(launch.ROOT / "templates/basic", project, ignore=shutil.ignore_patterns(".capillary"))
        panel = launch.Studio(session, project)
        panel.scan_security("desktop", {"windows": [
            dict(id="main", permissions=["UserPresence"], commands=["read"])]})
        report = panel.state["reports"]["security"]
        report["plugins"].append(dict(name="@sample/<svg>", version="1.0.0", permissions=["Secure"], verified=False))
        report["checks"][0]["guidance"] = 'Check <img src="private"> & review.'
        report["findings"][0]["title"] = '<button data-action="dev">Untrusted</button>'
        panel.write()

        # Exercise real static findings on the next two scans. Never approve a project command.
        (project / "web/fixture.html").write_text('<button onclick="test()">Fixture</button>')
        command = [*launch.CLI, "smoke", launch.STUDIO, "--script", launch.STUDIO / "tests/security_smoke.js",
                   "--timeout", "60"]
        if args.minimum:
            command.append("--minimum")
        if args.appearance:
            command += ["--appearance", args.appearance]
        if args.snapshot:
            command += ["--snapshot", args.snapshot.absolute()]
        app = subprocess.Popen(command, env=dict(os.environ, CAP_STUDIO_SESSION=str(session)),
                               start_new_session=os.name != "nt")
        try:
            with patch("launch.dialog", return_value=None) as ask:
                while app.poll() is None:
                    panel.tick()
                    time.sleep(.05)
                ask.assert_called_once()
                assert "Inspect windows" in ask.call_args.args[0]
            if app.returncode or panel.job:
                raise RuntimeError("Security Centre smoke test failed")
        finally:
            launch.terminate(app)


if __name__ == "__main__":
    main()
