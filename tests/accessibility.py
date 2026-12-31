"""Run a local axe-core bundle in disposable copies of Studio and Ledger."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio"))
import launch


def check(source, axe):
    with tempfile.TemporaryDirectory(prefix="capillary-a11y-") as temp:
        folder = Path(temp).resolve()
        project = folder / source.name
        shutil.copytree(source, project, ignore=shutil.ignore_patterns(".capillary", "__pycache__"))
        page = project / "web/index.html"
        shutil.copyfile(axe, page.parent / "axe.js")
        html = page.read_text(encoding="utf-8").replace("</head>", '<script src="axe.js"></script></head>')
        page.write_text(html, encoding="utf-8")
        env = os.environ.copy()
        if source.name == "studio":
            launch.Studio(folder, ROOT / "examples/ink", smoke=True).write()
            env["CAP_STUDIO_SESSION"] = str(folder)
        report = folder / "report.json"
        subprocess.run([*launch.CLI, "smoke", project, "--script", ROOT / "tests/accessibility.js",
                        "--minimum", "--timeout", "210", "--report", report], env=env, check=True)
        screens = json.loads(report.read_bytes())[0]["result"]
        expected = 26 if source.name == "studio" else 6
        if len(screens) != expected or any(screens.values()):
            raise RuntimeError(json.dumps(screens, indent=2))
        print(f"{source.name}: checked {expected} states", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("axe", type=Path, help="trusted axe.min.js from axe-core 4.11.1")
    args = parser.parse_args()
    for app in (ROOT / "examples/ledger", ROOT / "studio"):
        check(app, args.axe)
