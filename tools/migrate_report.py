"""Shared migration plan and offline estimates for a single window."""
from dataclasses import dataclass, field
import json
from pathlib import Path
import re


# Recommendations describe possible replacements, never grants.
SERVICES = {
    "clipboard": "Use .ClipboardRead or .ClipboardWrite only for the direction needed.",
    "clipboard-manager": "Use .ClipboardRead or .ClipboardWrite only for the direction needed.",
    "dialog": "Choose .Message, .OpenText, .ImportFile or .SaveText per operation. Review path semantics.",
    "fs": "Use .FileSystem for app-local text only. Redesign arbitrary path access.",
    "http": "Restrict .HTTP to configured HTTPS hosts.",
    "https": "Restrict .HTTP to configured HTTPS hosts.",
    "shell": "Review external URLs manually. Use .Process only for named bundled helpers.",
    "child_process": "Use .Process with a named bundled helper, never a renderer shell command.",
    "process": "Review lifecycle operations in Blood. Do not expose arbitrary processes.",
    "notification": "Review .Notifications and OS consent.",
    "sql": "Use .SQLite with validated queries and review database locations.",
    "store": "Use .Storage for non-secret app preferences.",
    "secure": "Use .Secure for secret storage.",
    "window": "Use .Window only for operations on the calling window.",
    "updater": "Configure signed updates before enabling .Updates.",
}
PACKAGES = {
    "better-sqlite3": "sql", "sqlite3": "sql", "electron-store": "store", "conf": "store",
    "keytar": "secure", "electron-updater": "updater", "node-notifier": "notification",
}
OPERATIONS = {
    "clipboard.readText": "Await capillary.clipboard.readText() with .ClipboardRead.",
    "clipboard.writeText": "Await capillary.clipboard.writeText(text) with .ClipboardWrite.",
    "dialog.showMessageBox": "Review button semantics and use .Message for message or confirm.",
    "dialog.showOpenDialog": "Use .OpenText for UTF-8 text or .ImportFile for a path delivered to Blood.",
    "dialog.showSaveDialog": "Use .SaveText for suggested names and text, without returning paths.",
    "Notification": SERVICES["notification"], "autoUpdater": SERVICES["updater"],
    "shell": SERVICES["shell"], "clipboard": SERVICES["clipboard"], "dialog": SERVICES["dialog"],
    "remote": "Remove remote access and validate narrowly scoped commands in Blood.",
}


def service(name):
    for prefix in ("@tauri-apps/plugin-", "@tauri-apps/api/", "tauri-plugin-", "tauri_plugin_", "node:"):
        if name.startswith(prefix):
            name = name[len(prefix):]
            if prefix == "tauri_plugin_":
                name = name.replace("_", "-")
            break
    key = name.split("/")[0]
    return SERVICES.get(PACKAGES.get(key, key))


def estimate(framework, web):
    size = sum(value.stat().st_size if isinstance(value, Path) else len(value.encode()) for value in web.values())
    lines = [f"Planned web files: {size:,} bytes ({len(web)} files, including any placeholder)."]
    reference = "benchmarks/results/macos-arm64-counter-5-release.json"
    try:
        data = json.loads((Path(__file__).resolve().parents[1] / reference).read_text(encoding="utf-8"))
        origin = framework.lower()
        before, after = (data["results"][key]["summary"] for key in (origin, "capillary"))
        versions = data["versions"]
        lines.extend([
            f"Reference only: {framework} {versions[origin]} → {versions['capillary']}, "
            f"{data['cpu']}, macOS {data['macOS']}. Desktop counter, {reference}.",
            "Installed size (one bundle) and median timings and memory across counter launches:",
        ])
        for label, key, scale, unit in (
            ("Installed size", "installedBytes", 1048576, "MiB"),
            ("First reply", "readyMs", 1, "ms"),
            ("Host and helpers", "totalBytes", 1048576, "MiB"),
            ("Initial serial IPC", "roundTripUs", 1, "µs/read"),
        ):
            a, b = (row[key] if key == "installedBytes" else row[key]["median"] for row in (before, after))
            lines.append(f"{label}: {a/scale:.2f} → {b/scale:.2f} {unit} ({(b/a-1):+.1%}).")
    except (OSError, KeyError, ValueError, TypeError, ZeroDivisionError):
        lines.append("Counter reference unavailable. Measure the two release builds locally.")
    lines.extend([
        "This application was never run. Reference deltas are illustrative, not predicted savings.",
        "Assets, plugins, WebView, hardware and workload affect the result. Compare release bundles on the same OS.",
        "Repeat first reply, memory and representative IPC measurements on the same machine. Check for regressions.",
    ])
    return lines


def clean(value):
    # Keep untrusted identifiers inside the indented Markdown block and out of terminal control sequences.
    return re.sub(r"[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]",
                  lambda match: ascii(match[0])[1:-1], value)


@dataclass
class Plan:
    framework: str
    config: dict
    entry: str
    options: dict = field(default_factory=dict)
    deps: list = field(default_factory=list)
    findings: list = field(default_factory=list)
    permissions: list = field(default_factory=list)
    actions: list = field(default_factory=list)
    web: dict = field(default_factory=dict)
    grants: set = field(default_factory=set)
    conversions: list = field(default_factory=list)
    main: object = None

    def dependency(self, group, name, hint, version=""):
        self.deps.append(f"{group}  {name}{version} — {hint}")
        if service(name):
            self.permissions.append(f"{group}  {name} — {service(name)}")

    def report(self):
        lines = [f"# {self.framework} migration report", "",
                 "Offline static analysis. No scripts, builds or package managers were run.",
                 "One visible window. No native permissions.", ""]
        for title, items in (
            ("Porting plan", [self.entry, json.dumps(self.config), json.dumps(self.options, ensure_ascii=False),
                              "1. Verify the local page and window settings. Review copied code before launching.",
                              "2. Port each handler in src/main.blood. Validate inputs and restrict commands per window.",
                              "Window commands: " + (", ".join(sorted(self.grants)) or "none"),
                              "3. Replace native dependencies. Review candidate permissions individually.",
                              "4. Test each workflow, including cancellation, errors and denied calls."]),
            ("Conversion plan and manual work", self.conversions + self.actions),
            ("Permission review (suggestions only)", list(dict.fromkeys(self.permissions))),
            ("Dependencies", self.deps),
            ("API and import inventory", self.findings),
            ("Renderer files", sorted(self.web)),
            ("Size and performance estimates", estimate(self.framework, self.web)),
        ):
            lines.extend([f"## {title}", ""])
            lines.extend("    " + clean(line) for line in items or ["None detected."])
            lines.append("")
        lines.extend(["## Before running", "",
                      "Static matches can miss aliases, dynamic code, inline scripts and bundled resources.",
                      "After review, run capillary inspect, capillary test and capillary smoke from the output directory.",
                      "The default smoke checks page and bridge readiness only. Add your own tests/smoke.js for behavior.", ""])
        return "\n".join(lines)
