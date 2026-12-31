"""Offline Electron and Tauri inventory and conservative, single-window migration."""
from bisect import bisect_right
from collections import defaultdict
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import posixpath
import re
import shutil
import tempfile

from migrate_report import OPERATIONS, Plan, clean, service


def commands(commands):
    parser = commands.add_parser("migrate", help="plan or scaffold a desktop app migration")
    actions = parser.add_subparsers(required=True)
    for kind, manifest in (("Electron", "package.json"), ("Tauri", "src-tauri/tauri.conf.json or tauri.conf.json")):
        action = actions.add_parser(kind.lower(), help=f"inspect a {kind} project offline")
        action.add_argument("path", type=Path, help=f"directory containing {manifest}")
        action.add_argument("-o", "--output", type=Path, help="write into a new directory outside the source")
        action.add_argument("-i", "--interactive", "--guided", action="store_true",
                            help="review the plan and choose app details, renderer and destination")
        if kind == "Electron":
            action.add_argument("--compat", action="store_true", help="include the Electron renderer compatibility module")
        action.set_defaults(migrate_action=run, framework=kind)


SKIP = {"node_modules", "vendor", "coverage", "release", "out", "target", "__pycache__"}
SCRIPTS = {".js", ".cjs", ".mjs", ".ts", ".tsx", ".jsx", ".mts", ".cts"}
ASSETS = {".js", ".mjs", ".css", ".png", ".jpg", ".jpeg", ".svg", ".webp", ".ico", ".gif",
          ".avif", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4", ".webm", ".wav"}
MAX_TEXT = 2 * 1024 * 1024
ADVICE = {
    "app": "Move lifecycle work into configure, .Started or .Ready.",
    "BrowserWindow": "Declare a capillary.Window and load a local HTML page.",
    "ipcMain": "Validate the payload in a Blood .Invoke handler and return a reply.",
    "ipcRenderer": "Use capillary.invoke with one JSON payload. Port events to capillary.on without the Electron event argument.",
    "contextBridge": "Replace preload exports with explicit commands on this window.",
    "webContents": "Use ui.emit for events. Port navigation and injected code manually.",
    "dialog": "Use capillary.dialog and grant only the required dialog operations.",
    "clipboard": "Use asynchronous capillary.clipboard and ClipboardRead or ClipboardWrite.",
    "Menu": "Declare MenuItem entries and handle .Menu.",
    "Tray": "Configure a desktop tray and handle its menu actions.",
    "globalShortcut": "Review desktop shortcuts and platform support.",
    "shell": "Review external navigation and privileged operations in Blood.",
    "Notification": "Review the notifications plugin and its permission.",
    "autoUpdater": "Configure signed Capillary updates.",
    "remote": "Remove remote access. Expose narrow commands in Blood.",
    "session": "Review cookies, protocols and network policies on the target webview.",
    "nativeTheme": "Use prefers-color-scheme in the renderer.",
    "screen": "Check target display scaling and window placement.",
    "protocol": "Review local assets and desktop URL registration.",
    "nativeImage": "Port image processing to a browser API or a native service.",
    "powerMonitor": "Review native lifecycle support on each platform.",
}
NODE = set("assert buffer child_process cluster crypto dns events fs http https module net os path process readline "
           "stream string_decoder tls tty url util v8 vm worker_threads zlib".split())


def advice(name):
    module = name.removeprefix("node:").split("/")[0]
    if name in ("electron", "electron/main", "electron/renderer"):
        return "Remove the Electron runtime after porting the APIs below."
    if name in ("electron-store", "conf"):
        return "Port preferences to capillary.store and migrate existing values."
    if name in ("better-sqlite3", "sqlite3"):
        return "Move queries to the SQLite plugin and check the data location."
    if name == "keytar":
        return "Use the secure plugin for credentials."
    if name == "electron-updater":
        return ADVICE["autoUpdater"]
    if name.startswith(("electron-", "@electron/", "@electron-forge/")):
        return "Review Electron tooling and replace packaging with capillary package."
    if module == "fs":
        return "Use scoped filesystem operations or user-selected text dialogs."
    if module in ("child_process", "worker_threads"):
        return "Move work to Blood or a named process helper."
    if module in ("http", "https", "net"):
        return "Review the HTTPS host list and HTTP service."
    if module in NODE or name.startswith("node:"):
        return "Node API unavailable in the webview. Use browser APIs or Blood."
    return "Check browser compatibility, native bindings and build requirements."


# Preserve token offsets for narrow edits. Hide comments, strings and common
# regex literals from API matching. Never evaluate source expressions.
TOKEN = re.compile(r"""//[^\r\n]*|/\*.*?(?:\*/|\Z)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|
                      /(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n\[])+/[a-z]*|
                      [\w$]+|=>|\.\.\.|\S""", re.S | re.X)
IDENT = r"[a-zA-Z_$][\w$]*"


def literal(tokens):
    if len(tokens) == 1 and re.fullmatch(r"""(['"])([^\\\r\n]*)\1""", tokens[0]):
        return tokens[0][1:-1]


def channel(tokens):
    value = literal(tokens)
    if value and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9._-]{0,63}", value) and not value.startswith("cap."):
        return value


def arguments(tokens, start):
    """Split one balanced call or object at its top-level commas."""
    if start >= len(tokens) or tokens[start] not in ("(", "{"):
        return []
    result, stack = [], []
    begin = start + 1
    for i in range(start, len(tokens)):
        item = tokens[i]
        if item in ("(", "[", "{"):
            stack.append(item)
        elif item in (")", "]", "}"):
            if stack.pop() != {")": "(", "]": "[", "}": "{"}[item]:
                return []
            if not stack:
                if i > begin:
                    result.append(tokens[begin:i])
                return result
        elif item == "," and len(stack) == 1:
            result.append(tokens[begin:i])
            begin = i + 1
    return []


def fields(tokens):
    if tokens[:1] != ["{"] or tokens[-1:] != ["}"]:
        return {}
    return {literal(item[:1]) or item[0]: item[2:] if item[1:2] == [":"] else []
            for item in arguments(tokens, 0) if item}


def source_path(tokens, parent):
    """Electron loadFile paths are app-relative. __dirname belongs to the main script."""
    if literal(tokens):
        return posixpath.normpath(literal(tokens))
    if tokens[:4] in (["path", ".", "join", "("], ["path", ".", "resolve", "("]) and tokens[-1] == ")":
        parts = arguments(tokens, 3)
        if (parts and parts[0] == ["__dirname"] and tokens.count("(") == 1
                and all(literal(arg) for arg in parts[1:])):
            return posixpath.normpath(posixpath.join(parent, *(literal(arg) for arg in parts[1:])))


def safe_label(value):
    # Blood strings support interpolation. Never insert arbitrary JS literals.
    return value and value.strip() and len(value.encode()) <= 256 and not re.search(r'["\\$\x00-\x1f\x7f]', value)


class Script:
    def __init__(self, name, source):
        self.name = name
        self.source = source
        self.newlines = [m.start() for m in re.finditer("\n", source)]
        self.matches = [m for m in TOKEN.finditer(source) if not m[0].startswith(("//", "/*"))]
        self.tokens = [m[0] for m in self.matches]

    def location(self, i):
        return f"{self.name}:{bisect_right(self.newlines, self.matches[i].start()) + 1}"

    def calls(self, receiver, method):
        t = self.tokens
        for i, word in enumerate(t):
            if word == receiver and t[i+1:i+4] == [".", method, "("]:
                yield i, arguments(t, i+3)

    def imports(self):
        t = self.tokens
        for i, word in enumerate(t):
            if word in ("require", "import") and t[i+1:i+2] == ["("]:
                name = literal(t[i+2:i+3])
            elif word in ("import", "from"):
                name = literal(t[i+1:i+2])
            else:
                continue
            if name:
                yield i, name

    def inventory(self, report, permissions):
        for i, name in self.imports():
            if service(name):
                permissions.append(f"{self.location(i)}  {name} — {service(name)}")
            if not name.startswith((".", "/")):
                report.append(f"{self.location(i)}  {name} — {advice(name)}")
        t = self.tokens
        for i, word in enumerate(t):
            if word in ("nodeIntegration", "contextIsolation", "sandbox", "webSecurity", "allowRunningInsecureContent",
                        "setPermissionRequestHandler", "setPermissionCheckHandler", "webviewTag"):
                permissions.append(f"{self.location(i)}  {word} — audit renderer trust boundaries. "
                                   "Keep isolation and replace privileged access with narrow commands.")
            if word not in ADVICE:
                continue
            api = word
            if t[i+1:i+2] == ["."] and i+2 < len(t):
                api += "." + t[i+2]
                if word in ("ipcMain", "ipcRenderer", "contextBridge", "webContents"):
                    args = arguments(t, i+3)
                    if args:
                        api += " " + (literal(args[0]) or "(dynamic name)")
            elif not i or t[i-1] != "new":
                continue
            hint = OPERATIONS.get(api, OPERATIONS.get(word))
            if hint:
                permissions.append(f"{self.location(i)}  {api} — {hint}")
            report.append(f"{self.location(i)}  {api} — {ADVICE[word]}")


def forwarders(script, report):
    """Only accept contextBridge exports forwarding an unchanged parameter or none."""
    exports = {}
    for i, args in script.calls("contextBridge", "exposeInMainWorld"):
        if len(args) != 2 or not re.fullmatch(IDENT, literal(args[0]) or ""):
            continue
        members = fields(args[1])
        if "..." in members or "[" in members:
            report.append(f"{script.location(i)}  Port computed preload exports manually.")
            continue
        for key, expr in members.items():
            if expr[:1] == ["async"]:
                expr = expr[1:]
            if "=>" not in expr:
                continue
            split = expr.index("=>")
            params, body = expr[:split], expr[split+1:]
            if params[:1] == ["("] and params[-1:] == [")"]:
                params = params[1:-1]
            if params and (len(params) > 1 or not re.fullmatch(IDENT, params[0])):
                continue
            if body[:4] != ["ipcRenderer", ".", "invoke", "("] or body[-1:] != [")"]:
                continue
            tail = [",", *params] if params else []
            if body[5:] == [*tail, ")"] and (name := channel(body[4:5])):
                exports[literal(args[0]), key] = (name, len(params))
        for key in members:
            if (literal(args[0]), key) not in exports:
                report.append(f"{script.location(i)}  Port window.{literal(args[0])}.{key} manually.")
    return exports


def apply_edits(script, edits, plan):
    parts = []
    cursor = 0
    for start, stop, replacement, name in sorted(edits):
        if name:
            plan.grants.add(name)
            plan.conversions.append(f"{script.location(start)}  → capillary.invoke({name})")
        parts.append(script.source[cursor:script.matches[start].start()])
        parts.append(replacement)
        cursor = script.matches[stop-1].end()
    parts.append(script.source[cursor:])
    return "".join(parts)


def renderer(script, exports, plan):
    report = plan.actions
    t = script.tokens
    edits, direct = [], []
    binding = None
    for i, word in enumerate(t):
        if word in ("const", "import") and t[i+1:i+4] == ["{", "ipcRenderer", "}"]:
            if word == "const" and t[i+4:i+7] == ["=", "require", "("] and t[i+8:i+9] == [")"]:
                end = i+9
            elif word == "import" and t[i+4:i+5] == ["from"]:
                end = i+6
            else:
                continue
            if literal(t[end-2:end-1] if word == "const" else t[end-1:end]) in ("electron", "electron/renderer"):
                if t[end:end+1] == [";"]:
                    end += 1
                elif end < len(t) and "\n" not in script.source[script.matches[end-1].end():script.matches[end].start()]:
                    continue
                binding = (i, end)
        if i and t[i-1] == ".":
            continue
        if word == "ipcRenderer" and t[i+1:i+4] == [".", "invoke", "("]:
            args = arguments(t, i+3)
            if 1 <= len(args) <= 2 and (name := channel(args[0])) and args[-1][:1] != ["..."]:
                direct.append((i, i+3, "capillary.invoke", name))
        if word == "window" and t[i+1:i+6:2] == [".", ".", "("]:
            target = exports.get((t[i+2], t[i+4]))
            if target:
                name, count = target
                args = arguments(t, i+5)
                if (not count and t[i+6:i+7] == [")"]) or (count and len(args) == 1 and args[0][:1] != ["..."]):
                    edits.append((i, i+6, f'capillary.invoke("{name}"' + (", " if count else ""), name))
                else:
                    report.append(f"{script.location(i)}  Review arguments for window.{t[i+2]}.{t[i+4]}.")
    # A mixed or shadowed binding cannot be safely removed.
    template_use = any(token.startswith("`") and "${" in token and "ipcRenderer" in token for token in t)
    if binding and direct and not template_use and t.count("ipcRenderer") == len(direct)+1:
        edits.extend([(*binding, "", None), *direct])
    elif "ipcRenderer" in t:
        report.append(f"{script.name}  Review ipcRenderer manually. Use a sole import, a literal command and at most one payload.")
    return apply_edits(script, edits, plan)


class Page(HTMLParser):
    def __init__(self, source, report):
        super().__init__()
        self.references = []
        self.report = report
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link" and attrs.get("href"):
            self.references.append(attrs["href"])
        elif tag in ("script", "img", "audio", "video", "source") and attrs.get("src"):
            self.references.append(attrs["src"])
        if (tag == "script" and not attrs.get("src")) or any(a.startswith("on") for a in attrs):
            self.report.append(f"HTML line {self.getpos()[0]}  Move inline scripts and handlers to a local JS file.")
        if tag in ("base", "iframe", "webview"):
            self.report.append(f"HTML line {self.getpos()[0]}  Review <{tag}> and use local, relative resources.")


def inventory(root, report, extra=()):
    import cli

    files = {}
    extensions = SCRIPTS | ASSETS | {".html"} | set(extra)
    for folder, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP and not d.startswith(".")
                         and not cli.linked(Path(folder) / d))
        for name in sorted(names):
            path = Path(folder) / name
            if name.startswith(".") or cli.linked(path) or not path.is_file():
                continue
            relative = path.relative_to(root).as_posix()
            if path.suffix.lower() == ".node":
                report.append(f"{relative}  Native Node addon. Replace with a Blood service.")
            if path.suffix.lower() in extensions:
                files[relative] = path
    return files


def read_text(path, report):
    if path.stat().st_size <= MAX_TEXT:
        try:
            return path.read_text(encoding="utf-8-sig")
        except UnicodeError:
            pass
    report.append(f"{path.name}  Skipped text over 2 MiB or invalid UTF-8. Review separately.")


def window_defaults(config):
    return dict(title=config["name"], width=900, height=600, min_width=320, min_height=240, resizable=True)


def window(main, config, report):
    result = window_defaults(config)
    if not main:
        return result, None, None
    parent = posixpath.dirname(main.name)
    t = main.tokens
    constructors = [i for i, word in enumerate(t) if word == "BrowserWindow" and t[i+1:i+2] == ["("]]
    options, receiver = {}, None
    if constructors:
        i = constructors[0]
        args = arguments(t, i+1)
        if args:
            options = fields(args[0])
            if not options:
                report.append("Check computed BrowserWindow options. Using window defaults.")
        if i >= 3 and t[i-2:i] == ["=", "new"]:
            receiver = t[i-3]
        if len(constructors) > 1:
            report.append("Multiple BrowserWindow calls. Port each additional window with separate grants.")
    values = {}
    for key, tokens in options.items():
        if key == "title":
            values[key] = literal(tokens)
        elif tokens in (["true"], ["false"]):
            values[key] = tokens == ["true"]
        elif len(tokens) == 1 and re.fullmatch("[0-9]{1,5}", tokens[0]):
            values[key] = int(tokens[0])
    for key in window_options(result, values, report):
        del options[key]
    prefs = fields(options.get("webPreferences", []))
    if prefs:
        del options["webPreferences"]
    preload = source_path(prefs.get("preload", []), parent)
    if preload:
        del prefs["preload"]
    for option in sorted(options.keys() | prefs.keys()):
        report.append(f"BrowserWindow.{option}  Unsupported or computed. Review manually. No Node integration is enabled.")
    page = None
    for i, token in enumerate(t):
        if token not in ("loadFile", "loadURL") or i < 2 or t[i-1] != "." or (receiver and t[i-2] != receiver):
            continue
        args = arguments(t, i+1)
        if token == "loadFile" and args:
            page = source_path(args[0], parent)
        if not page:
            report.append(f"{main.location(i)}  {token} requires a local HTML build. No URL or expression was evaluated.")
        break
    return result, page, preload


def window_options(result, options, report):
    used = set()
    if isinstance(options.get("title"), str) and safe_label(options["title"]):
        result["title"] = options["title"]
        used.add("title")
    if isinstance(options.get("resizable"), bool):
        result["resizable"] = options["resizable"]
        used.add("resizable")
    for key, target, minimum in (("width", "width", 100), ("height", "height", 80),
                                 ("minWidth", "min_width", 100), ("minHeight", "min_height", 80)):
        value = options.get(key)
        if isinstance(value, (int, float)) and minimum <= value <= 16384 and int(value) == value:
            result[target] = int(value)
            used.add(key)
    for size in ("width", "height"):
        if result["min_" + size] > result[size]:
            report.append(f"Reduced minimum {size} to fit the initial window.")
            result["min_" + size] = result[size]
    return used


def assets(page, files, transform, report, exclude=()):
    import cli

    output, pending = {}, [page]
    while pending:
        name = pending.pop()
        if name in output:
            continue
        path = files.get(name)
        if (not path or name in exclude or (name != page and path.suffix.lower() not in ASSETS)
                or not re.fullmatch(r"[\w./ -]+", name) or len(name.encode()) > 1024
                or path.stat().st_size > cli.MAX_WEB_FILE):
            report.append(f"{name}  Skipped unavailable or unsupported asset. Check the browser build.")
            continue
        if path.suffix.lower() not in (".js", ".mjs", ".css", ".html"):
            output[name] = path
            continue
        source = read_text(path, report)
        if source is None:
            continue
        if name == page:
            try:
                refs = Page(source, report).references
            except AssertionError:
                report.append(f"{name}  Malformed HTML. Review the page manually.")
                continue
        elif name.endswith(".css"):
            refs = re.findall(r"""(?:url\(\s*|@import\s+)["']?([^"')\s]+)""", re.sub(r"/\*.*?\*/", "", source, flags=re.S))
        else:
            script = Script(name, source)
            refs = [ref for i, ref in script.imports() if ref.startswith(".") and script.tokens[i] != "require"]
            source = transform(script)
        output[name] = source
        for ref in refs:
            if ref.startswith(("data:", "#")):
                continue
            if ref.startswith("/") or ":" in ref or "\\" in ref:
                report.append(f"{name}  Use relative local resources. Absolute and remote URLs were skipped.")
                continue
            relative = re.split(r"[?#]", ref)[0]
            pending.append(posixpath.normpath(posixpath.join(posixpath.dirname(name), relative)))
    return output


def metadata(package):
    import cli

    raw = package.get("productName") or package.get("name")
    name = re.sub(r"[^A-Za-z0-9 _-]", " ", raw if isinstance(raw, str) else "").lstrip(" -_")[:63].rstrip()
    if not name or not cli.windows.valid_component(name):
        name = "Migrated App"
    slug = re.sub("[^a-z0-9]", "", name.lower())
    version = package.get("version")
    return cli.validate({"name": name, "id": "local.capillary." + (slug if slug[0].isalpha() else "app" + slug),
                         "version": version if isinstance(version, str) and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version) else "0.1.0"})


def blood(options, grants, main, report):
    replies = defaultdict(list)
    if main:
        for _, args in main.calls("ipcMain", "handle"):
            if len(args) == 2:
                replies[channel(args[0])].append(args[1])
    handlers = []
    for name in sorted(grants):
        candidates = replies[name]
        expr = candidates[0] if len(candidates) == 1 else []
        if expr[:1] == ["async"]:
            expr = expr[1:]
        value = literal(expr[3:]) if expr[:3] == ["(", ")", "=>"] else None
        if safe_label(value):
            reply = f'return capillary.ok("{value}")'
            report.append(f"{name}  Copied a constant string reply. Verify its use in this window.")
        else:
            reply = 'return capillary.error("not_migrated", "Port this command to Blood.")'
            report.append(f"{name}  Stub returns not_migrated. Implement and validate the payload in src/main.blood.")
        handlers.append(f'    if req.name == "{name}" {{ {reply} }}\n')
    settings = "\n".join(f"            {key}: {json.dumps(value, ensure_ascii=False)}"
                         for key, value in {**options, "commands": sorted(grants)}.items())
    return f'''namespace app

@derive(Copy)
pub struct State {{}}
pub fn start() -> State {{ State {{}} }}

pub fn configure() -> capillary.App {{
    capillary.App {{
        windows: [capillary.Window {{
{settings}
        }}]
    }}
}}

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails {{ std.json.Bad }} {{
    if req.kind != .Invoke {{ return capillary.empty() }}
{"".join(handlers)}    capillary.unknown()
}}

test "the migrated window has no native permissions" {{
    let config = configure()
    assert config.validate().is_none()
    assert config.windows[0].permissions.len() == 0
}}
'''


def read_json(path):
    import cli

    if not path.is_file() or path.stat().st_size > MAX_TEXT:
        raise cli.Problem(f"Expected a regular {path.name} up to 2 MiB.")
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except RecursionError:
        raise cli.Problem(f"{path.name} is too deeply nested.") from None


def read_object(path):
    import cli

    value = read_json(path)
    if not isinstance(value, dict):
        raise cli.Problem(f"{path.name} must be an object.")
    return value


def dependencies(package, plan, suggest=advice):
    import cli

    for group in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        entries = package.get(group, {})
        if not isinstance(entries, dict):
            raise cli.Problem(f"package.json {group} must be an object.")
        for name, spec in sorted(entries.items()):
            version = f" {spec}" if isinstance(spec, str) and re.fullmatch(r"[0-9.^~*xX|<>= -]+", spec) else ""
            plan.dependency(group, name, suggest(name), version)


def analyze(root):
    import cli

    package = read_object(cli.local(root, "package.json"))
    config = metadata(package)
    plan = Plan("Electron", config, "")
    dependencies(package, plan)
    findings, actions = plan.findings, plan.actions
    files = inventory(root, findings)
    entry = package.get("main", "index.js")
    if not isinstance(entry, str):
        raise cli.Problem("package.json main must be a path.")
    entry = posixpath.normpath(entry)
    if entry == "index.js" and entry not in files and "main.js" in files:
        entry = "main.js"
    main = None
    for name, path in files.items():
        if path.suffix.lower() in SCRIPTS:
            source = read_text(path, findings)
            if source is not None:
                script = Script(name, source)
                script.inventory(findings, plan.permissions)
                if name == entry:
                    main = script
    if not main:
        actions.append(f"Check the main entry {entry}. No readable script found. Using window defaults.")
    options, page, preload = window(main, config, actions)
    if not main or "loadURL" not in main.tokens and "loadFile" not in main.tokens:
        page = next((name for name in ("index.html", "renderer/index.html", "src/renderer/index.html", "dist/index.html")
                     if name in files), None)
        if page:
            actions.append(f"Assuming {page} is the renderer. Verify the entry page.")
    exports = {}
    if preload:
        if preload in files and files[preload].suffix in SCRIPTS:
            exports = forwarders(Script(preload, read_text(files[preload], actions) or ""), actions)
        if not exports:
            actions.append(f"{preload}  No simple preload forwarders found. Port the bridge manually.")
    plan.entry = f"Main entry {entry}."
    plan.main, plan.options = main, options
    if page and page.endswith(".html"):
        plan.web = assets(page, files, lambda script: renderer(script, exports, plan),
                          actions, (entry, preload))
    plan.options["page"] = page
    return plan


def placeholder(plan):
    name = plan.config["name"]
    plan.options["page"] = "index.html"
    plan.actions.append("Using a placeholder. Replace web/index.html with a local browser build.")
    plan.web = {"index.html": f'<!doctype html><meta charset="utf-8"><title>{name}</title>'
                             f'<h1>{name}</h1><p>See MIGRATION.md to connect your renderer.</p>\n'}
    plan.grants.clear()


def guide(plan, args):
    import cli
    from scaffolds import ask

    def confirm(prompt, default="no"):
        while True:
            answer = ask(prompt, default).lower()
            if answer in ("yes", "y", "no", "n"):
                return answer in ("yes", "y")
            print("Answer yes or no.")

    print(clean(f"{plan.framework} → {plan.config['name']}. {plan.entry}"))
    if plan.web:
        print(clean(f"Page: {plan.options['page']}. Commands: {', '.join(sorted(plan.grants)) or 'none'}."))
        if not confirm("Copy the detected renderer and scaffold these commands", "yes"):
            plan.conversions.clear()
            plan.actions.append("Skipped the detected renderer and command migration at your request.")
            plan.web.clear()
    name = ask("App name", plan.config["name"])
    if plan.options["title"] == plan.config["name"]:
        plan.options["title"] = name
    plan.config = cli.validate({**plan.config, "name": name, "id": ask("App id", plan.config["id"])})
    if plan.framework == "Electron" and not args.compat:
        args.compat = confirm("Include electron-compat.mjs for manual renderer imports")
    if not args.output:
        output = ask("New output directory or '-' for analysis only", "-")
        if output != "-":
            args.output = Path(output)


def run(args):
    import cli

    root = args.path.resolve()
    if not root.is_dir():
        raise cli.Problem(f"Expected a project directory for {args.framework}.")
    if args.framework == "Tauri":
        import migrate_tauri
        plan = migrate_tauri.analyze(root)
    else:
        plan = analyze(root)
    if args.interactive:
        guide(plan, args)
    if not plan.web:
        placeholder(plan)
    if getattr(args, "compat", False):
        name = "electron-compat.mjs"
        if any(path.split("/")[0].casefold() == name for path in plan.web):
            raise cli.Problem(f"Cannot add {name} over a renderer asset. Omit --compat.")
        plan.web[name] = Path(__file__).with_name(name)
        plan.actions.append("Import { ipcRenderer, clipboard, dialog, app } from web/electron-compat.mjs "
                            "using a relative module path. Review async semantics. No imports are redirected automatically.")
    config, web = plan.config, plan.web
    source = blood(plan.options, plan.grants, plan.main, plan.actions)
    report = plan.report()
    print(report)
    if not args.output:
        print("Analysis only. Use -o OUTPUT to create a project.")
        return
    dest = args.output.resolve()
    if cli.linked(args.output) or dest.exists():
        raise cli.Problem(f"{args.output} already exists. Choose a new directory.")
    if any(parent.exists() and parent.samefile(root) for parent in dest.parents):
        raise cli.Problem(f"Choose a new output directory outside the {args.framework} source.")
    if args.interactive:
        from scaffolds import ask
        if ask(clean(f"Write the reviewed scaffold to {dest}"), "no").lower() not in ("y", "yes"):
            print("Analysis only. No project created.")
            return
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        project = Path(tmp) / "app"
        (project / "src").mkdir(parents=True)
        shutil.copyfile(cli.DEFAULT / "src/package.blood", project / "src/package.blood")
        cli.write_types(project)
        (project / "src/main.blood").write_text(source, encoding="utf-8")
        (project / "capillary.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
        (project / ".gitignore").write_text(".capillary/\n.DS_Store\n", encoding="utf-8")
        (project / "MIGRATION.md").write_text(report, encoding="utf-8")
        for name, data in web.items():
            target = project / "web" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if isinstance(data, Path):
                shutil.copyfile(data, target)
            else:
                target.write_bytes(data.encode("utf-8"))
        project.rename(dest)
    print(f"Created {dest}. Review MIGRATION.md before running.")
