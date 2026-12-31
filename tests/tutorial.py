"""Exercise the code in the Markdown walkthroughs against fresh starter apps."""
import json
import sys
from pathlib import Path
import re
import subprocess
import tempfile
from textwrap import indent

ROOT = Path(__file__).resolve().parents[1]
CLI = [sys.executable, "-X", "utf8", ROOT / "capillary"]


def smoke(project, script, expected):
    report = project / "result.json"
    subprocess.run([*CLI, "smoke", project, "--script", script, "--report", report], check=True)
    result = json.loads(report.read_text())[0]["result"]
    if result != expected:
        raise RuntimeError(f"The {project.name} walkthrough returned {result}, expected {expected}")


def electron():
    guide = (ROOT / "docs/electron.md").read_text(encoding="utf-8")
    guide = guide.split("## Port a counter command", 1)[1].split("## Check dependencies", 1)[0]
    grants, branch, button, listener, test = re.findall(r"```(?:html|blood|js)\n(.*?)\n```", guide, flags=re.S)
    with tempfile.TemporaryDirectory(prefix="capillary-port-") as tmp:
        project = Path(tmp) / "Tally"
        subprocess.run([*CLI, "new", project, "--id", "dev.example.tally"], check=True)
        source = project / "src/main.blood"
        code = source.read_text()
        code = re.sub(r"(?m)^            commands: .*$", indent(grants, " " * 12), code)
        reset = '        "reset" =>'
        source.write_text(code.replace(reset, indent(branch, " " * 8) + "\n" + reset))
        page = project / "web/index.html"
        reset = '<button id="reset" disabled>Reset</button>'
        page.write_text(page.read_text().replace(reset, reset + "\n    " + button))
        js = project / "web/main.js"
        js.write_text(js.read_text() + "\n" + listener + "\n")
        script = project / "tests/preset.js"
        script.write_text(test)
        smoke(project, script, {"count": 42, "code": "range"})


def pace():
    guide = (ROOT / "examples/pace/README.md").read_text(encoding="utf-8")
    section = guide.split("## 4. Add a slower rehearsal speed", 1)[1]
    blocks = dict(re.findall(r"```(html|blood|js)\n(.*?)\n```", section, flags=re.S))
    with tempfile.TemporaryDirectory(prefix="capillary-tutorial-") as tmp:
        project = Path(tmp) / "Rehearsal"
        subprocess.run([*CLI, "new", project, "--template", "pace", "--id", "dev.example.rehearsal"], check=True)
        html = project / "web/index.html"
        anchor = '<option value="120">'
        html.write_text(html.read_text().replace(anchor, blocks["html"] + "\n          " + anchor))
        script = project / "tests/slow.js"
        script.write_text(blocks["js"])
        blood = project / "src/main.blood"
        original = blood.read_text()
        updated, count = re.subn(r"(?m)^    if draft.wpm !=.*$", "    " + blocks["blood"], original)
        if count != 1:
            raise RuntimeError("The tutorial no longer matches the Blood handler")
        blood.write_text(updated)
        smoke(project, script, {"time": "0:06"})


if __name__ == "__main__":
    pace()
    electron()
