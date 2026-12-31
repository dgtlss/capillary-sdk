"""Mount the same examples as the web gallery, offline, in a packaged desktop webview."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CLI = [sys.executable, ROOT / "capillary"]


def prepare(project):
    subprocess.run([*CLI, "new", project, "--id", "dev.capillary.ui.catalog"], check=True)
    groups = json.loads(subprocess.check_output([*CLI, "ui", "list", "--json"]))
    subprocess.run([*CLI, "ui", "add", *map(str.lower, groups), "theme", "--project", project], check=True)
    config = project / "capillary.json"
    manifest = json.loads(config.read_text())
    manifest["tasks"] = {}
    config.write_text(json.dumps(manifest))
    items = [entry for path in sorted((ROOT / "ui/examples").glob("*.json"))
             for entry in json.loads(path.read_text(encoding="utf-8"))]
    names = [entry["id"] for entry in items]
    if len(set(names)) != len(names) or not set(names) <= set(sum(groups.values(), [])):
        raise ValueError("Invalid example IDs")
    web = project / "web"
    tags = [f'<link rel="stylesheet" href="capillary-ui/{name}.css">' for name in ("ui", *names)]
    tags.extend(f'<script defer src="capillary-ui/{name}.js"></script>' for name in ("ui", "design", *names))
    (web / "index.html").write_text('<!doctype html><html lang="en"><meta charset="utf-8"><title>Controls</title>'
                                    + "".join(tags) + '<script defer src="main.js"></script><main></main></html>')
    code = ['CapillaryTheme.apply({mode:"dark", density:"compact", accent:"#2366ef"});',
            'const mounted = [];', 'const main = document.querySelector("main");']
    for entry in items:
        name = entry["id"]
        factory = "Capillary" + "".join(part.capitalize() for part in name.split("-"))
        code.extend(["{", 'const slot = main.appendChild(document.createElement("div"));',
                     f'const control = {factory}(slot, {entry["options"]});'])
        if entry.get("ready"):
            code.append(f'({entry["ready"]})(control);')
        code.extend([f'if (!slot.querySelector(".cui-{name}")) throw Error("{name} failed to mount");',
                     f'mounted.push(["{name}", slot, control]);', "}"])
    (web / "main.js").write_text("\n".join(code), encoding="utf-8")
    (project / "tests/smoke.js").write_text("""
if (mounted.length !== %d) throw Error("Incomplete gallery after " + mounted.at(-1)?.[0]);
for (const [id, slot, control] of mounted) {
  control.destroy();
  if (slot.childElementCount) throw Error(id + " retained elements");
}
return { examples: mounted.length };
""" % len(items), encoding="utf-8")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        project = Path(tmp) / "Catalog"
        prepare(project)
        subprocess.run([*CLI, "smoke", project, "--timeout", "50"], check=True)
