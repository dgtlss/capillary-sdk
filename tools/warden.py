"""Offline release policy for a local Capillary project. Never load application code."""
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import stat
from urllib.parse import urlsplit

import cli
import plugin_install
import plugin_registry
import plugin_spec
import plugins
import publishing
import updates


MIB = 1024 * 1024
MAX_ENTRIES = 8192
MAX_TREE_BYTES = 128 * MIB
MANIFEST = "capillary.json"
LOCK = "capillary.lock"
SOURCES = "capillary_plugins"
RELEASES = ".capillary/distribution"
ERRORS = (cli.Problem, OSError, ValueError, TypeError, RecursionError, OverflowError)
SEVERITIES = ("critical", "high", "medium", "low", "info")
IDENT = re.compile(r"[A-Za-z][A-Za-z0-9_.-]{0,63}")
PERMISSIONS = set("""Window ClipboardRead ClipboardWrite OpenText ImportFile SaveText Message Storage
                     SQLite Secure HTTP FileSystem Process Notifications Updates UserPresence""".split())
SENSITIVE = {"Secure", "HTTP", "FileSystem", "Process", "ClipboardRead", "SQLite", "UserPresence"}
TOKEN = re.compile(rb"-----BEGIN (?:[A-Z0-9 ]{1,32} )?PRIVATE KEY-----|"
                   rb"\b(?:gh[pousr]_|github_pat_|sk_live_|rk_live_|sk-(?:proj-)?|xox[baprs]-)[\w-]{16,}|"
                   rb"(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bnpm_[a-zA-Z0-9]{36}\b")
LITERAL = re.compile(rb"""\b(?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|"""
                     rb"""password|private[_-]?key|secret[_-]?key)["']?\s*[:=]\s*["'][^"'\r\n]{8,512}["']|"""
                     rb"""\bbearer\s+[A-Za-z0-9._~+/-]{16,}""", re.I)


def _regular(info, limit):
    if (cli.is_link(info) or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or info.st_size > limit):
        raise ValueError("Unsafe or oversized file.")


def _read(path, limit):
    _regular(path.lstat(), limit)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        _regular(os.fstat(stream.fileno()), limit)
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("File exceeds audit limit.")
    return raw


def _tree(root, *, web):
    """Bound enumeration before sorting or handing an installation to the plugin verifier."""
    pending = [root]
    files = []
    entries = 0
    remaining = MAX_TREE_BYTES
    while pending:
        folder = pending.pop()
        if cli.linked(folder) or len(folder.relative_to(root).parts) > 32:
            raise ValueError("Linked or excessively deep tree.")
        with os.scandir(folder) as children:
            for child in children:
                entries += 1
                if entries > MAX_ENTRIES:
                    raise ValueError("Too many directory entries.")
                if web and child.name.startswith("."):  # cli.copy_tree skips dotfiles
                    continue
                path = Path(child.path)
                # Windows DirEntry.stat reports zero for st_nlink. Read the
                # actual count without following links before validating files.
                info = path.lstat()
                if cli.is_link(info):
                    raise ValueError("Linked project path.")
                if stat.S_ISDIR(info.st_mode):
                    pending.append(path)
                else:
                    _regular(info, min(remaining, cli.MAX_WEB_FILE))
                    remaining -= info.st_size
                    files.append(path)
    return sorted(files)


def _manifest(project, add):
    try:
        config = plugin_spec.parse(_read(cli.local(project, MANIFEST), MIB).decode("utf-8"))
        if not isinstance(config, dict):
            raise ValueError()
        if "updates" in config:
            try:
                updates.validate(config["updates"])
            except ERRORS:
                add("W-UPDATES-INVALID", "high", "Invalid update settings",
                    "The SDK rejected the update directory, public key or options.",
                    "Configure a plain HTTPS directory with capillary updates on each release platform.")
                del config["updates"]
        cli.validate(config)
        if len(config["version"]) > 64 or TOKEN.search(config["id"].encode()):
            raise ValueError()
        return config
    except ERRORS:
        raise ValueError("Use a valid, unlinked capillary.json up to 1 MiB. Check the SDK manifest schema.") from None


def _windows(spec):
    windows = spec.get("windows") if isinstance(spec, dict) else None
    if not isinstance(windows, list) or not 1 <= len(windows) <= 32:
        raise ValueError("Supply an inspect inventory with 1–32 windows.")
    result = {}
    for window in windows:
        if not isinstance(window, dict):
            raise ValueError("Invalid inspect window.")
        name, grants, commands = (window.get(k) for k in ("id", "permissions", "commands"))
        if (not isinstance(name, str) or not IDENT.fullmatch(name) or name in result or TOKEN.search(name.encode())
                or not isinstance(grants, list) or not all(isinstance(g, str) and g in PERMISSIONS for g in grants)
                or len(set(grants)) != len(grants) or not isinstance(commands, list) or len(commands) > 1024
                or not all(isinstance(c, str) and IDENT.fullmatch(c) and not c.startswith("cap.")
                           and not TOKEN.search(c.encode()) for c in commands) or len(set(commands)) != len(commands)):
            raise ValueError("Invalid or repeated window ID, permission or command in inspect inventory.")
        result[name] = dict(id=name, permissions=sorted(grants), commands=sorted(commands))
    return [result[name] for name in sorted(result)]


def _plugins(project, config, add):
    renderers = []
    try:
        path = cli.local(project, LOCK)
        if path.exists():
            _regular(path.lstat(), plugin_install.MAX_LOCK_BYTES)
        roots, records, _ = plugin_install._read_lock(project)
        if roots != config.get("plugins", {}) or len(records) > 512:
            raise ValueError()
    except ERRORS:
        add("W-LOCK", "high", "Missing, invalid or stale plugin lock",
            "The dependency graph could not be reconciled with the manifest.",
            "Review capillary install --dry-run and commit the matching manifest and lock.", LOCK)
        return [], []
    try:
        root = cli.local(project, SOURCES)
        if root.exists():
            _tree(root, web=False)
        plugin_install._check_inventory(project, records)
        safe = True
    except ERRORS:
        safe = False
        add("W-PLUGIN-TREE", "high", "Plugin inventory could not be verified",
            "The managed directory contains unexpected, unsafe, inaccessible or oversized paths.",
            "Preserve local edits outside the managed directory and restore reviewed locked sources.", SOURCES)

    if not records:
        return [], []
    try:
        catalog = plugin_registry.catalog()  # bundled only, no network or external signer
    except ERRORS:
        raise ValueError("Cannot read the SDK plugin catalog. Restore a trusted SDK installation.") from None
    entries = {(p["name"], p["version"]): p for p in catalog["plugins"]}
    result = []
    for name, record in sorted(records.items()):
        version = record["version"]
        package = f"{name}@{version}"
        installed = False
        if safe:
            try:
                folder = plugin_install._path(project, name)
                plugin_install._verify(folder, record)
                installed = True
                if "renderer" in record:
                    renderers.append(folder / "renderer")
            except ERRORS:
                add("W-PLUGIN-SOURCE", "high", "Missing or modified plugin",
                    f"Installed files for {package} could not be matched to the lock.",
                    "Save local changes and restore reviewed sources with capillary install --locked --trust.",
                    SOURCES + "/" + name[1:])
        entry = entries.get((name, version))
        matches = entry and entry["sha256"] == record["sha256"]
        if not entry:
            add("W-PLUGIN-UNKNOWN", "high", "Release outside the bundled catalog",
                f"The SDK has no reference for {package}.",
                "Check the issuer and run capillary audit against your trusted registry.", LOCK, package)
        elif not matches:
            add("W-PLUGIN-HASH", "critical", "Plugin digest mismatch",
                f"The lock and bundled catalog disagree for {package}.",
                "Stop distribution and reconcile the lock with verified upstream sources.", LOCK, package)
        elif not entry["verified"]:
            add("W-PLUGIN-PUBLISHER", "medium", "Unverified publisher",
                f"The bundled catalog does not verify the publisher of {package}.",
                "Confirm the publisher and review the exact release sources.", LOCK, package)
        if entry and entry.get("retired"):
            add("W-PLUGIN-RETIRED", "high", "Retired plugin release", f"{package} is retired.",
                "Review the retirement notice and replace the locked release.", LOCK, package)
        if any(a["name"] == name and plugin_spec.matches(version, a["version"]) for a in catalog["advisories"]):
            add("W-PLUGIN-ADVISORY", "high", "Plugin advisory", f"A bundled advisory applies to {package}.",
                "Review capillary audit for the advisory and upgrade or remove the affected version.", LOCK, package)
        if not plugin_install._compatible(record):
            add("W-PLUGIN-TARGET", "medium", "Plugin incompatible with this host",
                f"{package} does not support this SDK version or host platform.",
                "Run capillary audit on the target SDK and release host.", LOCK, package)
        permissions = sorted(record["permissions"])
        if any(TOKEN.search(p.encode()) for p in permissions) or TOKEN.search(name.encode()):
            raise ValueError("Invalid plugin identifier or permission.")
        result.append(dict(name=name, version=version, permissions=permissions,
                           verified=bool(installed and matches and entry["verified"])))
    return result, renderers


class _Page(HTMLParser):
    """Look for conflicts with CAP_CSP, which is supplied by the native host."""
    conflict = False
    dev = False

    def handle_starttag(self, tag, pairs):
        attrs = {key: value or "" for key, value in pairs}
        if any(key.startswith("on") and value for key, value in attrs.items()):
            self.conflict = True
        if tag == "style" or attrs.get("style"):
            self.conflict = True
        if tag == "link" and "stylesheet" in attrs.get("rel", "").lower().split():
            source = attrs.get("href", "")
        elif tag == "script":
            kind = attrs.get("type", "").split(";")[0].strip().lower()
            if (kind not in ("", "module", "importmap", "speculationrules")
                    and not kind.endswith(("javascript", "ecmascript"))):
                return
            source = attrs.get("src", "")
        else:
            return
        src = re.sub(r"[\t\r\n]", "", source).strip()
        local = src.lower().startswith(("capillary://app/", "https://capillary.invalid/"))
        if not src or src.startswith(("//", "\\")) or (re.match(r"^[\w+.-]+:", src) and not local):
            self.conflict = True
        if "/@vite/client" in src or "/@react-refresh" in src:
            self.dev = True


def _assets(project, config, renderers, production, add):
    if config.get("renderer") == "native":
        return
    try:
        root = cli.local(project, config.get("frontend", "web"))
        files = _tree(root, web=True)
        if not any(path.suffix.lower() == ".html" for path in files):
            add("W-FRONTEND", "high", "Missing frontend entry",
                "The configured frontend has no HTML page.",
                "Build the frontend and check the output directory in capillary.json.", MANIFEST, "entry")
        for renderer in renderers:
            files.extend(_tree(renderer, web=True))
        remaining = MAX_TREE_BYTES
        for path in files:
            raw = _read(path, min(remaining, cli.MAX_WEB_FILE))
            remaining -= len(raw)
            relative = path.relative_to(project).as_posix()
            suffix = path.suffix.lower()
            if TOKEN.search(raw) or LITERAL.search(raw) or suffix in (".p12", ".pfx", ".key", ".jks", ".env"):
                add("W-CREDENTIAL", "critical", "Possible packaged credential",
                    "A credential pattern or sensitive file type was found in a renderer asset.",
                    "Remove it from the shipped frontend, revoke exposed credentials and rebuild.", relative)
            if production and suffix == ".map":
                add("W-SOURCE-MAP", "medium", "Source map included in release assets",
                    "The frontend contains a map that may include original source.",
                    "Keep private debugging maps outside the packaged frontend.", relative)
            if suffix in (".html", ".htm"):
                page = _Page()
                page.feed(raw.decode("utf-8-sig"))
                page.close()
                if page.conflict:
                    add("W-CSP", "high", "Markup conflicts with the host CSP",
                        "The page uses inline or nonlocal scripts or styles, or an inline event handler.",
                        "Use local script and stylesheet files and register listeners in local JavaScript.", relative)
                if page.dev:
                    add("W-DEV-CLIENT", "high", "Development client in packaged HTML",
                        "The entry includes a development server module.",
                        "Build the production frontend and point frontend to its output directory.", relative)
    except ERRORS + (AssertionError,):
        add("W-FRONTEND", "high", "Frontend inspection incomplete",
            "The packaged tree is missing or includes unreadable, linked, oversized or invalid assets.",
            "Build the frontend, check the configured path and inspect files against Warden limits.")


def _local(host):
    return (host == "localhost" or host.endswith(".localhost") or host == "0.0.0.0"
            or bool(re.fullmatch(r"127(?:[.]\d{1,3}){1,3}", host)))


def _privileges(config, services, windows, production, add):
    if "process" in services:
        add("W-HELPERS", "medium", "Review bundled helper access",
            "The process service can run allowlisted binaries with application privileges.",
            "Keep only required helper names, validate inputs and sign the bundled helpers.")
    if production and any(_local(host) for host in config.get("services", {}).get("http", [])):
        add("W-LOCAL-HTTP", "high", "Local host in release HTTP allowlist",
            "The service allows a local destination, which may be a development endpoint.",
            "Remove development hosts and review any required on-device integration.")
    if not windows:
        add("W-INVENTORY", "medium" if production else "info", "Window grants unknown",
            "No inspect inventory was supplied. Service settings alone do not establish renderer access.",
            "Supply --inventory from a trusted build of this revision.")
        return
    enabled = {permission[1:]: bool(config.get(section, {}).get(key))
               for section, key, permission in plugins.BUILTINS.values() if permission}
    enabled["Updates"] = "updates" in config
    # UserPresence and ClipboardRead have no separate manifest switch.
    for permission in sorted(enabled.keys() | SENSITIVE):
        active = enabled.get(permission)
        granted = [w["id"] for w in windows if permission in w["permissions"]]
        if granted and active is False:
            add("W-INACTIVE-GRANT", "medium", "Grant without an enabled capability",
                f"{permission} is granted to {', '.join(granted)} but its capability is disabled.",
                "Remove the dormant permission from those windows.", "src/main.blood", permission)
        elif active and not granted and permission != "Updates":
            add("W-UNUSED-SERVICE", "medium", "Capability has no window grant",
                f"No inventoried window has {permission}.",
                "Check native use and disable the capability if unnecessary.", MANIFEST, permission)
        elif permission in SENSITIVE and len(granted) > 1:
            add("W-SHARED-GRANT", "medium", "Sensitive permission shared by windows",
                f"{permission} is granted to {', '.join(granted)}.",
                "Keep the grant only on windows that need direct access.", "src/main.blood", permission)


def _release(project, config, add):
    settings = config.get("updates")
    if settings and _local(urlsplit(settings["url"]).hostname.lower()):
        add("W-LOCAL-UPDATES", "high", "Local update destination",
            "The updater points to a local endpoint.", "Use the production HTTPS directory you control.")
    if not settings:
        add("W-MANUAL-UPDATES", "info", "Manual update path",
            "No valid automatic update configuration was found.",
            "Document how users obtain and verify replacement builds.")
    seen = set()
    for target in ("macos-arm64", "windows-x64"):
        relative = f"{RELEASES}/{config['name']}-{config['version']}-{target}.json"
        try:
            path = cli.local(project, relative)
            if not path.exists():
                continue
            seen.add(target)
            report = plugin_spec.parse(_read(path, MIB).decode("utf-8-sig"))
            publishing.validate_receipt(report, config, "stable")
            if report["platform"] != target.split("-")[0]:
                raise ValueError()
        except ERRORS:
            add("W-RECEIPT", "high", "Invalid release evidence",
                f"The {target} receipt is unsafe, unreadable or inconsistent with this stable release.",
                "Regenerate the receipt with capillary release and verify the downloads.", relative)
    if not seen:
        add("W-SIGNING", "medium", "Signing evidence unavailable",
            "No current Mac or Windows stable release receipt was found in the default location.",
            "Verify the intended publisher and retain the release receipt or equivalent platform evidence.", RELEASES)
    if settings and "macPublicKey" not in settings and (not seen or "macos-arm64" in seen):
        add("W-SPARKLE-KEY", "high" if "macos-arm64" in seen else "info", "Mac updater key absent",
            "Sparkle needs a public key. Windows App Installer does not require one.",
            "For Mac updates, configure the feed on the signing Mac with capillary updates.")


def _compare(report, baseline, add):
    try:
        if (not isinstance(baseline, dict) or baseline["kind"] != "warden" or type(baseline["schema"]) is not int
                or baseline["schema"] != 1 or baseline["appId"] != report["appId"]
                or baseline["profile"] != report["profile"] or not isinstance(baseline["coverage"]["windows"], bool)
                or not all(isinstance(baseline[k], list) for k in ("services", "windows", "plugins", "findings"))
                or not all(isinstance(s, str) for s in baseline["services"])):
            raise ValueError()
        previous = {f["fingerprint"] for f in baseline["findings"]}
        if (len(previous) != len(baseline["findings"]) or
                not all(re.fullmatch("[0-9a-f]{64}", key) for key in previous)):
            raise ValueError()
        before = {}
        if baseline["coverage"]["windows"]:
            before = {w["id"]: w for w in _windows(baseline)}
        elif baseline["windows"]:
            raise ValueError()
        declared = {}
        for package in baseline["plugins"]:
            permissions = package["permissions"]
            if not isinstance(permissions, list) or not all(isinstance(p, str) for p in permissions):
                raise ValueError()
            name = plugin_spec.name(package["name"])
            if name in declared:
                raise ValueError()
            declared[name] = set(permissions)
    except (ValueError, KeyError, TypeError):
        raise ValueError("Supply a schema 1 Warden baseline for this app ID and profile.") from None
    if before and not report["windows"]:
        raise ValueError("The baseline includes window grants. Supply a current inspect inventory to compare.")
    if before:
        for window in report["windows"]:
            name = window["id"]
            for field in ("permissions", "commands"):
                keys = set(window[field]) - set(before.get(name, {}).get(field, []))
                for key in sorted(keys):
                    grant = field == "permissions"
                    add("W-NEW-PERMISSION" if grant else "W-NEW-COMMAND",
                        "high" if grant and key in SENSITIVE else "medium", "New window " + field[:-1],
                        f"Window {name} now grants {key}.",
                        "Review the additional access and remove grants the window does not need.",
                        "src/main.blood", (name, key))
    for service in sorted(set(report["services"]) - set(baseline["services"])):
        add("W-NEW-SERVICE", "medium", "New native service", f"The manifest now enables {service}.",
            "Review the service and restrict its use to trusted windows.", MANIFEST, service)
    for package in report["plugins"]:
        name = package["name"]
        for key in sorted(set(package["permissions"]) - declared.get(name, set())):
            add("W-NEW-PLUGIN-PERMISSION", "medium", "New plugin permission request",
                f"{name} now requests {key}. This declaration does not grant access.",
                "Review the plugin changes and confirm the requested access is necessary.", LOCK, (name, key))
    current = {f["fingerprint"] for f in report["findings"]}
    return dict(added=sorted(current - previous), resolved=sorted(previous - current))


def audit(project, *, profile="ci", spec=None, baseline=None):
    """Return only policy evidence. The caller owns thresholds, report storage and inspect execution."""
    if profile not in ("ci", "production"):
        raise ValueError("Choose the ci or production profile.")
    project = Path(project)
    findings = []

    def add(rule, severity, title, detail, fix, path=MANIFEST, subject=None):
        identity = json.dumps([rule, path, subject], separators=(",", ":")).encode("ascii")
        fingerprint = hashlib.sha256(identity).hexdigest()
        encoded = path.encode("utf-8", "replace")
        if not path.isprintable() or TOKEN.search(encoded) or LITERAL.search(encoded):
            path = "[redacted path]"
        findings.append(dict(id=rule, severity=severity, title=title, detail=detail, fix=fix,
                             path=path, fingerprint=fingerprint))

    config = _manifest(project, add)
    windows = _windows(spec) if spec is not None else []
    services = sorted(key for key, setting in config.get("services", {}).items() if setting)
    packages, renderers = _plugins(project, config, add)
    production = profile == "production"
    _privileges(config, services, windows, production, add)
    _assets(project, config, renderers, production, add)
    if production:
        _release(project, config, add)
    report = dict(schema=1, kind="warden", appId=config["id"], version=config["version"], profile=profile,
                  findings=findings, windows=windows, plugins=packages, services=services,
                  coverage=dict(windows=spec is not None), changes=dict(added=[], resolved=[]))
    if baseline is not None:
        report["changes"] = _compare(report, baseline, add)
    findings.sort(key=lambda f: (SEVERITIES.index(f["severity"]), f["id"], f["path"], f["fingerprint"]))
    return report
