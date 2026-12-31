"""Portable, source-only Capillary plugin format. Parsing never executes package code."""
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

SYSTEMS = {"macos", "windows", "linux"}
REQUIRED = set("schema name version title description license repository category platforms sdk permissions dependencies".split())
OPTIONAL = {"blood", "renderer", "native", "commands"}
MAX_BYTES = 2 * 1024 * 1024
MAX_FILES = 128
DEVICE = re.compile(r"(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?", re.I)
IDENT = re.compile(r"[a-z][a-z0-9-]{0,39}")
NUMBER = r"(?:0|[1-9][0-9]{0,8})"
TYPES = ("bool", "str", "i64", "f64")
RESERVED = set("await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield eval arguments then constructor prototype".split())


def parse(data):
    def unique(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ValueError("Duplicate plugin JSON key.")
        return obj
    try:
        return json.loads(data, object_pairs_hook=unique)
    except RecursionError as exc:
        raise ValueError("Plugin JSON is too deeply nested.") from exc


def name(text):
    if isinstance(text, str) and text.startswith("@"):
        parts = text[1:].split("/")
        if len(parts) == 2 and all(IDENT.fullmatch(p) and not DEVICE.fullmatch(p) for p in parts):
            return text
    raise ValueError("Expected a portable lowercase plugin name such as @team/barcode.")


def version(text):
    if not isinstance(text, str) or not re.fullmatch(rf"{NUMBER}\.{NUMBER}\.{NUMBER}", text):
        raise ValueError("Plugin versions must use X.Y.Z.")
    return tuple(map(int, text.split(".")))


def requirement(text):
    version(text[1:] if isinstance(text, str) and text.startswith(("^", "~")) else text)
    return text


def matches(candidate, constraint):
    current = version(candidate)
    op = requirement(constraint)[0]
    if op not in "^~":
        return candidate == constraint
    base = version(constraint[1:])
    keep = 2 if op == "~" else 1 if base[0] else 2 if base[1] else 3
    return current >= base and current[:keep] == base[:keep]


def https(url):
    if (not isinstance(url, str) or not url.isascii() or "\\" in url or
            re.search(r"[\x00-\x20\x7f]", url) or len(url) > 512):
        raise ValueError("Expected an HTTPS URL.")
    parts = urlsplit(url)
    if (parts.scheme != "https" or not parts.hostname or parts.username is not None
            or parts.fragment or parts.query or parts.port == 0):
        raise ValueError("Use HTTPS without credentials, query or fragment.")
    return parts


def manifest(data):
    if (not isinstance(data, dict) or type(data.get("schema")) is not int or data["schema"] != 1
            or REQUIRED - data.keys() or data.keys() - REQUIRED - OPTIONAL):
        raise ValueError("Expected a schema 1 plugin.json with all required fields and no unknown keys.")
    name(data["name"])
    version(data["version"])
    requirement(data["sdk"])
    https(data["repository"])
    for key, limit in (("title", 80), ("category", 48), ("description", 400), ("license", 80)):
        value = data[key]
        if not isinstance(value, str) or not value.strip() or not value.isprintable() or len(value) > limit:
            raise ValueError(f"Invalid plugin {key}. Use 1–{limit} printable characters.")
    for key in ("platforms", "permissions"):
        items = data[key]
        if (not isinstance(items, list) or len(items) > 64
                or not all(isinstance(s, str) and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_.:-]{0,63}", s) for s in items)
                or len(items) != len(set(items))):
            raise ValueError(f"Invalid plugin {key}. Use an array of distinct names.")
    systems = set(data["platforms"])
    if not systems or not systems <= SYSTEMS:
        raise ValueError("Specify supported platforms from macos, windows and linux.")
    deps = data["dependencies"]
    if not isinstance(deps, dict) or len(deps) > 64 or data["name"] in deps:
        raise ValueError("Expected a plugin dependency map without self references.")
    for package, spec in deps.items():
        name(package)
        requirement(spec)
    if not data.keys() & {"renderer", "native", "blood"}:
        raise ValueError("Declare a renderer, blood or native entry point.")
    if "renderer" in data and data["renderer"] != "renderer/index.js":
        raise ValueError("Use renderer/index.js as the renderer entry point.")
    if "blood" in data:
        module = data["blood"]
        if (not isinstance(module, str) or not re.fullmatch("[a-z][a-z0-9_]{0,85}", module)
                or module in {"app", "capillary", "bridge", "inspector", "std"}):
            raise ValueError("Expected a unique lowercase Blood package name.")
    commands = data.get("commands", {})
    if not isinstance(commands, dict) or len(commands) > 128 or (commands and "blood" not in data):
        raise ValueError("Blood commands require a Blood package.")
    for method, spec in commands.items():
        if (not isinstance(method, str) or not re.fullmatch("[a-z][a-zA-Z0-9_]{0,63}", method)
                or data["blood"] == "cap" or len(data["blood"] + "." + method) > 64
                or method in RESERVED or not isinstance(spec, dict) or set(spec) != {"input", "output"}
                or any(t not in TYPES for t in spec.values())):
            raise ValueError("Each command needs a safe method name and input/output types from i64, f64, str, bool.")
    if "native" in data:
        if ("linux" in systems or data["native"] != {s: f"native/{s}/main.c" for s in systems}
                or "Process" not in data["permissions"]):
            raise ValueError("Native helpers require Process and native/<platform>/main.c for each platform (macos, windows).")
    return data


def _path(path):
    if path in ("README.md", "plugin.json", "LICENSE", "LICENSE.md", "LICENSE.txt"):
        return
    parts = path.split("/")
    if (len(path) > 160 or len(parts) < 2 or parts[0] not in {"src", "tests", "renderer", "native"}
            or not path.endswith((".blood", ".c", ".h", ".js", ".mjs", ".ts", ".css", ".json", ".txt"))
            or any(not re.fullmatch("[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}", p)
                   or p.endswith(".") or DEVICE.fullmatch(p) for p in parts)):
        raise ValueError("Invalid plugin source path. Only portable source, test, manifest and documentation files are supported.")


def validate(files):
    if not isinstance(files, dict) or not 1 <= len(files) <= MAX_FILES:
        raise ValueError(f"Provide at most {MAX_FILES} plugin files.")
    seen = set()
    total = 0
    for path, content in files.items():
        if not isinstance(path, str) or not isinstance(content, str) or "\0" in content:
            raise ValueError("Plugins must contain UTF-8 text sources.")
        _path(path)
        total += len(content.encode("utf-8"))
        if total > MAX_BYTES:
            raise ValueError("Plugin exceeds 2 MiB.")
        lower = path.lower()
        if lower in seen or any(p.startswith(lower + "/") or lower.startswith(p + "/") for p in seen):
            raise ValueError("Plugin source paths collide.")
        seen.add(lower)
    if not files.get("plugin.json") or not files.get("README.md", "").strip():
        raise ValueError("Include plugin.json and README.md.")
    data = manifest(parse(files["plugin.json"]))
    if data.get("commands") and seen & {"renderer/bridge.js", "renderer/bridge.d.ts"}:
        raise ValueError("The generated plugin bridge needs its own filename.")
    required = set(data.get("native", {}).values())
    if "blood" in data:
        required.update({"src/package.blood", "src/main.blood"})
    if "renderer" in data:
        required.add(data["renderer"])
    for path in required:
        if not files.get(path, "").strip():
            raise ValueError(f"Missing plugin source {path}.")
    for path in files:
        section = {"src": "blood", "renderer": "renderer", "native": "native"}.get(path.split("/")[0])
        if section and section not in data:
            raise ValueError(f"Undeclared {section} source.")
    return data


def read(path):
    """Collect an explicit source tree. Never package hidden credentials or follow links."""
    root = Path(path)
    files = {}
    remaining = MAX_BYTES
    def visit(folder):
        nonlocal remaining
        if folder.is_symlink() or getattr(folder, "is_junction", lambda: False)():
            raise ValueError("Plugin sources cannot contain links.")
        if folder.is_dir():
            if len(folder.relative_to(root).parts) > 8:
                raise ValueError("Excessive plugin directory depth.")
            for child in sorted(folder.iterdir()):
                if folder == root and child.name in {".git", ".gitignore", ".DS_Store", ".blood", "build", "target"}:
                    continue
                visit(child)
            return
        relative = folder.relative_to(root).as_posix()
        _path(relative)
        if not folder.is_file() or len(files) >= MAX_FILES or folder.stat().st_size > remaining:
            raise ValueError("Invalid file or plugin size limit exceeded.")
        raw = folder.read_bytes()
        remaining -= len(raw)
        files[relative] = raw.decode("utf-8")
    visit(root)
    validate(files)
    return files


def digest(files):
    canonical = json.dumps(files, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def entry(files):
    return {**validate(files), "files": files, "size": sum(len(s.encode("utf-8")) for s in files.values()),
            "sha256": digest(files), "verified": False}
