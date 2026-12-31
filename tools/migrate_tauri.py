"""Static Tauri v1/v2 JSON configuration, Rust and renderer migration."""
import json
import posixpath
import re

import cli
import migrate
from migrate_report import Plan, service


def advice(name):
    if service(name):
        return service(name)
    if name in ("@tauri-apps/api", "@tauri-apps/api/core", "@tauri-apps/api/tauri"):
        return "Replace invoke with capillary.invoke and validate JSON in Blood."
    if name == "@tauri-apps/api/event":
        return "Use capillary.on with the payload directly and ui.emit for events."
    if name.startswith(("@tauri-apps/", "tauri")):
        return "Replace the Tauri runtime or plugin. Check platform support and permissions."
    return migrate.advice(name)


def cargo(path, plan):
    """Read dependency names only. Never resolve path, git or workspace dependencies."""
    if not path.is_file():
        plan.actions.append("No Cargo.toml found. Inventory the Rust dependencies manually.")
        return
    source = migrate.read_text(path, plan.actions)
    if not source:
        return
    section = ""
    for line in source.splitlines():
        line = line.strip()
        if line.startswith("["):
            section = ""
            match = re.fullmatch(r"\[(?:.*\.)?((?:dev-|build-)?dependencies)(?:\.([\w-]+))?\]\s*(?:#.*)?", line)
            if not match:
                continue
            section, name = match.groups()
            if name:
                section, group = "", section
            else:
                continue
        elif section and (match := re.match(r"""["']?([\w-]+)["']?\s*=""", line)):
            name, group = match[1], section
        else:
            continue
        hint = advice(name) if name.startswith("tauri") else "Review Rust functionality and port required logic to Blood."
        plan.dependency("Cargo " + group, name, hint)


# Hide common Rust comments, strings and raw strings before matching attributes.
RUST = re.compile(r'//[^\n]*|/\*.*?(?:\*/|\Z)|r(#*)".*?"\1|"(?:\\.|[^"\\])*"', re.S)
COMMAND = re.compile(r"#\s*\[\s*(?:tauri\s*::\s*)?command\b[^\]]*\]\s*"
                     r"(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)")


def rust(path, source, plan):
    code = RUST.sub(lambda m: "\n" * m[0].count("\n") + " ", source)
    for match in COMMAND.finditer(code):
        line = code.count("\n", 0, match.start()) + 1
        plan.findings.append(f"{path}:{line}  Rust command {match[1]} — verify registration, argument names, "
                             "state and error handling. Port to .Invoke in src/main.blood.")
    for match in re.finditer(r"\b(tauri_plugin_\w+)::|\b(generate_handler|invoke_handler|emit|listen)\b\s*!?\s*[(\[]", code):
        location = f"{path}:{code.count(chr(10), 0, match.start()) + 1}"
        if match[1]:
            plan.findings.append(f"{location}  {match[1]} — {advice(match[1])}")
        else:
            plan.findings.append(f"{location}  {match[2]} — review command registration or port events to ui.emit and capillary.on.")


def capability(origin, item, plan):
    if isinstance(item, str):
        plan.permissions.append(f"{origin}  Review referenced capability {item}.")
        return
    if not isinstance(item, dict) or not isinstance(item.get("permissions", []), list):
        raise cli.Problem(f"Invalid Tauri capability in {origin}.")
    scope = ", ".join(f"{key}={json.dumps(item[key])}" for key in ("identifier", "windows", "webviews", "platforms")
                      if key in item)
    plan.permissions.append(f"{origin}  Capability {scope}. Check which windows actually receive it.")
    if "remote" in item:
        plan.permissions.append(f"{origin}  Remove remote webview access. Review origins before porting.")
    for permission in item.get("permissions", []):
        key = permission.get("identifier") if isinstance(permission, dict) else permission
        if not isinstance(key, str):
            raise cli.Problem(f"Invalid Tauri permission in {origin}.")
        hint = service(key.removeprefix("core:").split(":")[0]) or "Review scope and replace with a narrow grant or handler."
        if isinstance(permission, dict):
            hint += " Audit allow/deny scopes manually."
        plan.permissions.append(f"{origin}  {key} — {hint}")


def permissions(app, files, prefix, plan):
    security = section(app, "security")
    if "csp" in security:
        plan.permissions.append("Review the original CSP against Capillary's local-only renderer policy.")
    for group, permissions in section(app, "allowlist").items():
        if permissions is False:
            continue
        names = [f"{group}.{key}" for key, value in permissions.items() if value] if isinstance(permissions, dict) else [group]
        for name in names:
            plan.permissions.append(f"allowlist.{name} — {service(group) or 'Replace broad access with explicit grants.'}")
    refs = security.get("capabilities", [])
    if not isinstance(refs, list):
        raise cli.Problem("Tauri security.capabilities must be an array.")
    for item in refs:
        capability("security.capabilities", item, plan)
    for name, path in files.items():
        if not name.startswith(prefix + "capabilities/"):
            continue
        if path.suffix != ".json":
            plan.permissions.append(f"{name}  Review this capability manually. Only JSON is analyzed.")
            continue
        data = migrate.read_json(path)
        items = data.get("capabilities", [data]) if isinstance(data, dict) else data
        if not isinstance(items, list):
            raise cli.Problem(f"Invalid Tauri capabilities in {name}.")
        for item in items:
            capability(name, item, plan)


def renderer(script, plan):
    """Rewrite a sole named invoke import only if every reference is accounted for."""
    tokens = script.tokens
    binding = None
    edits = []
    for i, word in enumerate(tokens):
        if (word == "import" and tokens[i+1:i+5] == ["{", "invoke", "}", "from"]
                and migrate.literal(tokens[i+5:i+6]) in ("@tauri-apps/api/core", "@tauri-apps/api/tauri")):
            stop = i + 6
            if tokens[stop:stop+1] == [";"]:
                stop += 1
            elif stop < len(tokens) and "\n" not in script.source[script.matches[stop-1].end():script.matches[stop].start()]:
                continue
            binding = (i, stop)
        if word != "invoke" or tokens[i+1:i+2] != ["("]:
            continue
        start = i
        if i > 0 and tokens[i-1] == ".":
            if i < 4 or tokens[i-4:i] not in (["__TAURI__", ".", "core", "."], ["__TAURI__", ".", "tauri", "."]):
                continue
            start -= 4
            if start >= 2 and tokens[start-2:start] == ["window", "."]:
                start -= 2
            if start and tokens[start-1] == ".":
                continue
        args = migrate.arguments(tokens, i+1)
        if 1 <= len(args) <= 2 and (name := migrate.channel(args[0])) and args[-1][:1] != ["..."]:
            edits.append((start, i+1, "capillary.invoke", name))
        else:
            plan.actions.append(f"{script.location(i)}  Port dynamic, plugin, spread or multi-argument invoke manually.")
    bare = any(tokens[start] == "invoke" for start, _, _, _ in edits)
    if bare:
        if (not binding or tokens.count("invoke") != len(edits)+1
                or any(t.startswith("`") and "invoke" in t for t in tokens)):
            plan.actions.append(f"{script.name}  Ambiguous invoke binding. Review all invocations manually.")
            return script.source
        edits.append((*binding, "", None))
    return migrate.apply_edits(script, edits, plan)


def section(config, key):
    value = config.get(key, {})
    if not isinstance(value, dict):
        raise cli.Problem(f"Tauri {key} must be an object.")
    return value


def analyze(root):
    prefix = "src-tauri/" if cli.local(root, "src-tauri").is_dir() else ""
    entry = prefix + "tauri.conf.json"
    conf = migrate.read_object(cli.local(root, entry))
    app = section(conf, "tauri" if "tauri" in conf else "app")
    build = section(conf, "build")
    path = cli.local(root, "package.json")
    package = migrate.read_object(path) if path.is_file() else {}
    config = migrate.metadata({**package, **section(conf, "package"), **conf})
    plan = Plan("Tauri", config, f"Configuration {entry}.")
    migrate.dependencies(package, plan, advice)
    cargo(cli.local(root, prefix + "Cargo.toml"), plan)
    files = migrate.inventory(root, plan.findings, {".rs", ".json", ".toml", ".json5"})
    permissions(app, files, prefix, plan)
    for name in section(conf, "plugins"):
        plan.dependency("Configured plugin", name, service(name) or "Review plugin settings and native behavior.")
    for name, path in files.items():
        if path.suffix.lower() not in migrate.SCRIPTS | {".rs"}:
            continue
        source = migrate.read_text(path, plan.findings)
        if source is None:
            continue
        if path.suffix == ".rs":
            rust(name, source, plan)
            continue
        script = migrate.Script(name, source)
        for i, module in script.imports():
            if not module.startswith((".", "/")):
                plan.findings.append(f"{script.location(i)}  {module} — {advice(module)}")
                if service(module):
                    plan.permissions.append(f"{script.location(i)}  {module} — {service(module)}")
        for i, token in enumerate(script.tokens):
            if token not in ("invoke", "listen", "emit"):
                continue
            start = i + 1
            if script.tokens[start:start+1] == ["<"]:
                # Inventory simple TypeScript generics without rewriting typed source.
                try:
                    start = script.tokens.index(">", start, start+32) + 1
                except ValueError:
                    continue
            if script.tokens[start:start+1] == ["("]:
                args = migrate.arguments(script.tokens, start)
                key = (migrate.literal(args[0]) if args else None) or "(dynamic name)"
                hint = "validate payloads in Blood" if token == "invoke" else "use capillary.on or ui.emit"
                plan.findings.append(f"{script.location(i)}  {token} {key} — {hint}.")

    windows = app.get("windows", [])
    if not isinstance(windows, list) or not all(isinstance(w, dict) for w in windows):
        raise cli.Problem("Tauri windows must be an array of objects.")
    if len(windows) > 1:
        plan.actions.append("Multiple Tauri windows. Port additional windows with separate grants.")
    selected = windows[0] if windows else {}
    plan.options = migrate.window_defaults(config)
    used = migrate.window_options(plan.options, selected, plan.actions)
    for key in sorted(selected.keys() - used - {"url"}):
        plan.actions.append(f"Review Tauri window option {key} manually.")
    dist = build.get("frontendDist", build.get("distDir", "../dist" if prefix else "dist"))
    url = selected.get("url", "index.html")
    if isinstance(dist, str) and isinstance(url, str) and not re.search(r"[:\\?#]", dist + url):
        folder = posixpath.normpath(posixpath.join(prefix, dist))
        page = posixpath.normpath(url)
        if folder != ".." and not folder.startswith(("/", "../")) and page.endswith(".html"):
            base = "" if folder == "." else folder + "/"
            frontend = {key[len(base):]: path for key, path in files.items() if key.startswith(base)}
            plan.entry += f" Frontend {folder}."
            plan.options["page"] = page
            plan.web = migrate.assets(page, frontend, lambda script: renderer(script, plan), plan.actions)
    if not plan.web:
        plan.actions.append("No readable local frontendDist/distDir page. Supply a browser build inside the project.")
    plan.actions.append("Build hooks, Rust handlers, scopes and plugins were not imported. Review all capability "
                        "files, including any inactive definitions, and check CSP and sidecars.")
    return plan
