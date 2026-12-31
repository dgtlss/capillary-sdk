"""Compile project-owned binary schemas and window grants into the host."""
import json
from pathlib import Path
import re
import shutil

import windows

IDENTIFIER = r"[A-Za-z][A-Za-z0-9_.-]{0,63}"
WIDTHS = {"u8": 1, "i8": 1, "u16": 2, "i16": 2, "u32": 4, "i32": 4,
          "u64": 8, "i64": 8, "f32": 4, "f64": 8}
LIMIT = 64 << 20


def identifier(value):
    return isinstance(value, str) and re.fullmatch(IDENTIFIER, value)


def layout(name, spec):
    rows, columns = spec.get("rows"), spec.get("columns")
    if type(rows) is not int or not 1 <= rows <= LIMIT:
        raise ValueError(f"Expected a positive row count for buffer {name}.")
    if not isinstance(columns, dict) or not 1 <= len(columns) <= 64:
        raise ValueError(f"Expected 1–64 columns in buffer {name}.")
    offset, fields = 0, []
    for key, kind in columns.items():
        if not identifier(key) or not isinstance(kind, str) or kind not in WIDTHS:
            raise ValueError(f"Invalid column or type in buffer {name}.")
        width = WIDTHS[kind]
        offset += -offset % width
        fields.append([key, kind, offset])
        offset += rows * width
    if offset > LIMIT:
        raise ValueError(f"Buffer {name} exceeds 64 MiB.")
    return dict(name=name, rows=rows, columns=fields, byteLength=offset, windows=spec["windows"])


def validate(config):
    if "buffers" not in config:
        return
    specs = config["buffers"]
    if not isinstance(specs, dict) or not 1 <= len(specs) <= 64:
        raise ValueError("Expected an object declaring up to 64 buffers.")
    dynamic_size = 0
    for name, spec in specs.items():
        if (not identifier(name) or not isinstance(spec, dict)
                or spec.keys() - {"file", "dynamic", "rows", "columns", "windows"}):
            raise ValueError("Invalid buffer declaration.")
        grants = spec.get("windows")
        if (not isinstance(grants, list) or not 1 <= len(grants) <= 32
                or not all(identifier(w) for w in grants) or len(grants) != len(set(grants))):
            raise ValueError(f"Buffer {name} requires distinct window grants.")
        schema = layout(name, spec)
        if spec.get("dynamic") is True and "file" not in spec:
            dynamic_size += schema["byteLength"]
            if dynamic_size > LIMIT:
                raise ValueError("Dynamic buffers exceed 64 MiB combined.")
            continue
        path = spec.get("file")
        if ("dynamic" in spec or not isinstance(path, str) or len(path) > 1024
                or any(not p or p.startswith(".") or not windows.valid_component(p) for p in path.split("/"))):
            raise ValueError(f"Buffer {name} needs a relative project file or dynamic set to true.")


def check_declarations(config, declared):
    ids = {window["id"] for window in declared["windows"]}
    for name, spec in config.get("buffers", {}).items():
        if not set(spec["windows"]) <= ids:
            raise ValueError(f"Buffer {name} grants an undeclared window.")


def resource_name(index):
    return f"Buffer{index}.bin"


def install_host(config, declared, work):
    """Generate an identical grant table for packaged and universal builds."""
    validate(config)
    check_declarations(config, declared)
    schemas, definitions = [], []
    for index, (name, spec) in enumerate(config["buffers"].items()):
        schema = layout(name, spec)
        size = schema["byteLength"]
        filename = json.dumps(resource_name(index)) if "file" in spec else "NULL"
        # Only validated ASCII identifiers and generated filenames enter C.
        grants = ", ".join(json.dumps(w) for w in spec["windows"])
        definitions.append(f'    {{"{name}", {filename}, {size}, {{{grants}, NULL}}, NULL}},')
        schemas.append(schema)
    (work / "buffer_config.h").write_text("\n".join(definitions) + "\n", encoding="ascii")
    return schemas


def install(project, config, declared, work, resources):
    import cli

    if "buffers" not in config:
        return
    schemas = install_host(config, declared, work)
    web = cli.local(project, config.get("frontend", "web"))
    for index, schema in enumerate(schemas):
        name, size = schema["name"], schema["byteLength"]
        spec = config["buffers"][name]
        if "file" not in spec:
            continue
        source = cli.local(project, spec["file"])
        if (not source.is_file() or source.stat().st_nlink != 1
                or any(web.samefile(p) for p in source.parents if project in p.parents)):
            raise ValueError(f"Buffer {name} requires a regular, unlinked file outside the web root.")
        target = resources / resource_name(index)
        if source.stat().st_size != size:
            raise ValueError(f"Buffer {name} requires exactly {size} bytes.")
        shutil.copyfile(source, target)
        if target.stat().st_size != size:
            raise ValueError(f"Buffer {name} changed during build.")

    # Wrap the full installer so dev, release and every host transport share the same code.
    handler = (Path(__file__).resolve().parents[1] / "renderer/buffer.js").read_text(encoding="utf-8")
    bridge = resources / "bridge.js"
    source = bridge.read_text(encoding="utf-8")
    bridge.write_bytes(("((metadata) => {\nmetadata.buffer = " + handler + "\n(metadata.window, "
                        + json.dumps(schemas, separators=(",", ":")) + ");\n" + source + "\n(metadata);\n})").encode())
