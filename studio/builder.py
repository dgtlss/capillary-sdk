"""Create a standalone, unprivileged app from a bounded, declarative Studio draft."""
import html
import json
from pathlib import Path
import re
import shutil

import cli
import windows

STUDIO = Path(__file__).resolve().parent
REGIONS = ("toolbar", "sidebar", "settings")
LIMIT = 128 * 1024


def require(ok, message="Invalid application draft."):
    if not ok:
        raise ValueError(message)


def shape(obj, keys):
    require(isinstance(obj, dict) and obj.keys() == set(keys.split()))


def label(text):
    return (isinstance(text, str) and text.strip() and len(text.encode()) <= 256
            and not re.search(r"[\x00-\x1f\x7f]", text))


def identifier(text):
    return isinstance(text, str) and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_.-]{0,63}", text)


def validate_control(c):
    shape(c, "id label kind enabled value items action")
    kind, value, items = c["kind"], c["value"], c["items"]
    require(identifier(c["id"]) and label(c["label"]) and type(c["enabled"]) is bool)
    require(isinstance(value, str) and len(value.encode()) <= 4096 and not re.search(r"[\0\r\n]", value))
    require(isinstance(items, list))
    if kind == "select":
        require(1 <= len(items) <= 128 and all(map(label, items)) and
                len(set(items)) == len(items) and value in items)
    else:
        require(not items and (kind in ("search", "text") or
                (kind == "button" and not value) or (kind == "toggle" and value in ("true", "false"))))
    require(c["action"] == "Report" or (kind == "button" and
            c["action"] in ("Reset page", "Increment", "Clear completed")))


def parse(value):
    require(isinstance(value, str) and 0 < len(value.encode()) <= LIMIT, "Limit the draft to 128 KiB.")
    data = json.loads(value)
    shape(data, "name id window blocks accent")
    config = cli.validate(dict(name=data["name"], id=data["id"], version="0.1.0"))
    require(windows.valid_component(config["name"]), "Choose a portable project name.")
    w = data["window"]
    shape(w, "id title width height min_width min_height resizable titlebar vibrancy toolbar sidebar settings")
    require(identifier(w["id"]) and label(w["title"]) and w["titlebar"] in ("standard", "unified", "hidden"))
    require(all(type(w[k]) is bool for k in ("resizable", "vibrancy")))
    for axis, minimum in (("width", 100), ("height", 80)):
        size, lower = w[axis], w["min_" + axis]
        require(type(size) is int and type(lower) is int and minimum <= lower <= size <= 16384)
    seen = set()
    for region in REGIONS:
        require(isinstance(w[region], list) and len(w[region]) <= 64)
        for c in w[region]:
            validate_control(c)
            require(c["id"] not in seen, "Control IDs must be unique.")
            seen.add(c["id"])
    require(data["accent"] in ("Blue", "Teal", "Plum", "Rust"))
    require(isinstance(data["blocks"], list) and 1 <= len(data["blocks"]) <= 32)
    for block in data["blocks"]:
        shape(block, "kind label value")
        kind, value = block["kind"], block["value"]
        require(kind in ("Heading", "Paragraph", "Checklist", "Counter", "Notes", "Reset"))
        require(label(block["label"]) and isinstance(value, str) and "\0" not in value and len(value.encode()) <= 8192)
        if kind == "Counter":
            require(re.fullmatch("-?[0-9]{1,6}", value), "Use a whole number up to six digits.")
    return config, data


def literal(value):
    # Escape Blood source delimiters, interpolation, controls and directional overrides.
    if type(value) in (bool, int, list):
        if type(value) is list:
            return "[" + ", ".join(map(literal, value)) + "]"
        return json.dumps(value)
    return '"' + re.sub(r'["\\$\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]',
                        lambda match: "\\u{%x}" % ord(match[0]), value) + '"'


def window_source(window):
    fields = [f"{k}: {literal(window[k])}" for k in
              ("id", "title", "width", "height", "min_width", "min_height", "resizable", "titlebar", "vibrancy")]
    for region in REGIONS:
        group = []
        for control in window[region]:
            props = [f"{k}: {literal(control[k])}" for k in ("id", "label", "kind", "value", "items", "enabled")]
            group.append("capillary.Control { " + ", ".join(props) + " }")
        if group:
            fields.append(region + ": [\n            " + ",\n            ".join(group) + "\n        ]")
    return "capillary.Window {\n        " + "\n        ".join(fields) + "\n    }"


def destination(parent, name):
    require(parent.is_absolute() and parent.is_dir() and not cli.linked(parent) and parent.resolve() == parent,
            "Choose an existing folder without links.")
    require(windows.valid_component(name) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 _-]{0,62}", name))
    dest = parent / name
    require(not cli.linked(dest) and not dest.exists(), "This folder already exists. Choose another location or name.")
    return dest


def create(parent, config, data):
    dest = destination(parent, config["name"])
    template = STUDIO / "starter"
    source = (template / "main.blood").read_text(encoding="utf-8").replace("WINDOW_DRAFT", window_source(data["window"]))
    page = (template / "index.html").read_text(encoding="utf-8").replace("APP_NAME", config["name"])
    page = page.replace("<!--DATA-->", html.escape(json.dumps(data)))
    # Exclusive creation also rejects a destination created while the confirmation was open.
    dest.mkdir(mode=0o700)
    try:
        for part in ("src", "web", "tests"):
            (dest / part).mkdir()
        for name, contents in {
            "capillary.json": json.dumps(config, indent=2) + "\n",
            "src/main.blood": source,
            "web/index.html": page,
            ".gitignore": ".capillary/\n.DS_Store\n",
        }.items():
            (dest / name).write_text(contents, encoding="utf-8")
        for src, target in ((template / "package.blood", "src/package.blood"),
                            (template / "main.js", "web/main.js"), (template / "smoke.js", "tests/smoke.js"),
                            (STUDIO / "web/page.js", "web/page.js"), (STUDIO / "web/page.css", "web/page.css"),
                            (STUDIO.parent / "renderer/capillary.d.ts", "capillary.d.ts")):
            shutil.copyfile(src, dest / target)
    except OSError:
        shutil.rmtree(dest, ignore_errors=True)
        raise
    return dest
