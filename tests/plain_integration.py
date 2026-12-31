"""Run with a display, or xvfb-run -a python3 tests/plain_integration.py on Linux."""
from pathlib import Path
import json
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def cli(*args):
    subprocess.run([sys.executable, ROOT / "capillary", *args], check=True, cwd=ROOT)


WINDOWS = """namespace app

@derive(Copy)
pub struct State { visits: u64 = 0 }
pub fn start() -> State { State {} }

pub fn configure() -> capillary.App {
    capillary.App { windows: [
        capillary.Window {
            title: "Primary"
            controls: [
                capillary.Control { id: "open", label: "Open" },
                capillary.Control { id: "close", label: "Close" },
                capillary.Control { id: "status", kind: "label", label: "Status" }
            ]
        },
        capillary.Window {
            title: "Secondary", id: "other", visible: false
            controls: [
                capillary.Control { id: "display", kind: "label", label: "Name", state: "name" },
                capillary.Control { id: "level", kind: "slider", label: "Level", value: "0", state: "percent" },
                capillary.Control { id: "fill", kind: "progress", label: "Complete", value: "0", state: "percent" },
                capillary.Control { id: "unit", kind: "dropdown", label: "Unit", items: ["A", "a"], value: "A", enabled: false }
            ]
            settings: [capillary.Control { id: "name", kind: "text", label: "Name", state: "name" }]
        }
    ] }
}

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails { std.json.Bad } {
    if req.kind == .Started {
        ui.publish("name", "Fresh")
        ui.publish("percent", "25")
    }
    if req.kind == .Ready && req.window == "other" {
        state.visits += 1
        ui.control("main", "status", "Visit ${state.visits}")
    }
    if req.kind == .Closed && req.window == "other" { ui.control("main", "status", "Closed") }
    if req.kind == .Control {
        if req.name == "open" { ui.open("other") }
        if req.name == "close" { ui.close("other") }
        if req.name == "name" {
            ui.publish("name", req.decode<str>()?)
            ui.publish("percent", "90")
            ui.control("other", "unit", "a")
        }
        // A silent update must never re-enter this handler.
        if req.name == "level" || req.name == "unit" { return capillary.unknown() }
    }
    capillary.empty()
}
"""


def exercise(project, source, steps, *args):
    (project / "src/main.blood").write_text(source, encoding="utf-8")
    script = project / "tests/smoke.json"
    script.write_text(json.dumps(steps), encoding="utf-8")
    cli("smoke", project, "--script", script, *args)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="capillary-plain-") as temp:
        project = Path(temp) / "Test"
        cli("new", project, "--template", "plain")
        assert not (project / "web").exists()
        cli("smoke", project, "--minimum")
        doc = (ROOT / "docs/plain.md").read_text(encoding="utf-8")
        example = re.search(r"```blood\n(.*?)\n```", doc, re.S).group(1)
        exercise(project, example, [{"control": "add", "expect": {"total": "1"}}])
        exercise(project, WINDOWS, [
            {"control": "open", "expect": {"status": "Visit 1"}},
            {"control": "close", "expect": {"status": "Closed"}},
            {"control": "open", "expect": {"status": "Visit 2"}},
        ])
        exercise(project, WINDOWS, [
            {"expect": {"display": "Fresh", "name": "Fresh", "level": "25", "fill": "25", "unit": "A"}},
            {"control": "name", "value": "Žofie 🍐",
             "expect": {"display": "Žofie 🍐", "level": "90", "fill": "90", "unit": "a"}},
        ], "--window", "other")
