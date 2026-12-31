"""Install the basic and workspace controls and run the UI guide in a real webview."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CLI = [sys.executable, ROOT / "capillary"]
CONTROLS = ("tabs", "toolbar", "context-menu", "combobox", "color-picker",
            "property-inspector", "notifications", "task-list")


def prepare(project):
    subprocess.run([*CLI, "new", project, "--id", "dev.capillary.ui.workspace"], check=True)
    manifest = project / "capillary.json"
    config = json.loads(manifest.read_text())
    config["tasks"] = {}
    manifest.write_text(json.dumps(config))
    source = project / "src/main.blood"
    source.write_text(source.read_text().replace("commands: [", 'compute: ["indexFiles"]\n            commands: ['))
    subprocess.run([*CLI, "ui", "add", "basics", *CONTROLS, "--project", project], check=True)
    guide = (ROOT / "docs/ui.md").read_text(encoding="utf-8")
    basics = guide.split("### Basic controls", 1)[1].split("### Document tabs,", 1)[0]
    markup = re.search(r"```html\n(.*?)\n```", basics, re.S).group(1)
    print_source = re.search(r"```js\n(.*?)\n```", basics, re.S).group(1)
    examples = guide.split("### Document tabs,", 1)[1].split("## Vite and framework", 1)[0]
    scripts = re.findall(r"```js\n(.*?)\n```", examples, re.S)
    extra = ("textarea", "label", "checkbox", "switch", "radio-group", "slider", "badge")
    assets = "".join(f'<link rel="stylesheet" href="capillary-ui/{name}.css">'
                     f'<script defer src="capillary-ui/{name}.js"></script>' for name in (*extra, *CONTROLS))
    hosts = "".join(f'<div id="{name}"></div>'
                    for name in ("tools", "actions", "documents", "font", "properties", "ink", "jobs", "updates"))
    web = project / "web"
    (web / "print.js").write_text(print_source, encoding="utf-8")
    (web / "index.html").write_text(f'<!doctype html><html lang="en"><meta charset="utf-8"><title>Notes</title>'
                                    f'<main>{markup}{assets}<script defer src="main.js"></script>{hosts}</main></html>')
    (web / "main.js").write_text("CapillaryUI.theme();\n" + "\n".join(scripts), encoding="utf-8")
    (project / "tests/smoke.js").write_text("""
const check = (ok, name) => { if (!ok) throw Error(name); };
titleField.set("  ");
check(!printForm.checkValidity(), "blank document");
titleField.set("Map.pdf");
paper.set("A3");
printers.select("Studio");
addJob.element.click();
check(queue.rows.length === 1 && queue.rows[0].printer === "Studio" && queue.rows[0].paper === "A3", "print job");
check(titleField.value === "" && paper.value === "A4", "form reset");
for (const control of [titleField, paper, addJob, queue, printers]) control.destroy();
check(!printForm.querySelector("input, button, select"), "form cleanup");
const mount = () => printForm.appendChild(document.createElement("div"));
const extraNotes = CapillaryTextarea(mount(), { label: "Notes", name: "note", value: "Ready" });
const custom = document.createElement("input");
custom.id = "extra";
printForm.append(custom);
const customLabel = CapillaryLabel(mount(), { text: "Extra", htmlFor: "extra" });
check(customLabel.element.control === custom, "label association");
const colorMode = CapillaryCheckbox(mount(), { label: "Colour", name: "color", checked: true });
const autosave = CapillarySwitch(mount(), { label: "Autosave", name: "auto" });
const layout = CapillaryRadioGroup(mount(), { label: "Layout", name: "layout",
  items: [{ value: "p", label: "Portrait" }], value: "p" });
const zoom = CapillarySlider(mount(), { label: "Zoom", name: "zoom", value: 50, step: 5 });
const stateBadge = CapillaryBadge(mount(), { text: "Draft" });
stateBadge.set("Saved", "success");
check(stateBadge.element.textContent === "Saved", "status");
zoom.set(65);
autosave.set(true);
const data = new FormData(printForm);
check(data.get("note") === "Ready" && data.get("auto") === "on" && data.get("color") === "on" &&
      data.get("zoom") === "65" && data.get("layout") === "p", "native form data");
printForm.reset();
check(zoom.value === 50 && !autosave.checked, "reset controls");
for (const control of [extraNotes, customLabel, colorMode, autosave, layout, zoom, stateBadge]) control.destroy();
custom.remove();
check(!printForm.querySelector("div > *"), "basic cleanup");
draft.value = "Remember the coloured map";
documents.select("brief");
document.querySelector("#tools button").click();
check(documents.value === "notes" && draft.value.includes("map"), "draft lost");
actions.open();
check(document.querySelector('[role="menuitem"]') === document.activeElement, "menu focus");
actions.close();
font.select("monospace");
check(draft.style.fontFamily === "monospace", "font selection");
document.querySelector("#properties input[type=checkbox]").click();
check(draft.style.fontWeight === "bold", "inspector");
document.querySelector("#ink button:last-child").click();
check(ink.value === "#007459", "preset");
await indexNotes();
check(jobs.items[0]?.state === "done", JSON.stringify(jobs.items));
check(document.getElementById("updates").textContent.includes("Notes indexed"), "notification");
for (const control of [actions, documents, tools, font, properties, ink, jobs, updates]) control.destroy();
check(!document.querySelector("main > div > *"), "cleanup");
return { controls: 20, indexed: true };
""", encoding="utf-8")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        app = Path(tmp) / "Workspace"
        prepare(app)
        subprocess.run([*CLI, "smoke", app, "--timeout", "45"], check=True)
