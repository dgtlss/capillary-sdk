"""Launch the trusted Studio app and supervise one SDK job at a time."""
from __future__ import annotations

import argparse
from collections import deque
import json
import os
from pathlib import Path
import platform
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time

STUDIO = Path(__file__).resolve().parent
ROOT = STUDIO.parent
sys.path.insert(0, str(ROOT / "tools"))
import cli
import builder
import profiler
import plugin_directory
import security
import security_centre
from dialogs import choose_database, dialog
from sqlite_browser import Browser, PAGE_SIZE
from project import CHANNELS, PLUGINS, inspect

CLI = [sys.executable, "-X", "utf8", str(ROOT / "capillary")]
INSPECTIONS = ("inspect", "components", "security-inspect")
JOBS = {
    "security-inspect": "Run this project’s Blood configuration to include window permissions and commands in a local security scan. Window drafts stay unchanged.",
    "components": "Run the Blood configuration to inspect windows, controls and permissions. Window drafts stay unchanged.",
    "inspect": "Run the Blood configuration and replace Studio’s window drafts with the declared windows. No source files will change.",
    "check": "Check sources and run the Blood configuration.",
    "build": "Compile the app and replace the local release build.",
    "package": "Build the app and replace its local archive.",
    "dev": "Run the app and automatically rebuild it as you edit.",
    "profile": "Build the app and measure startup, resource use and release size.",
    "crashes": "Read local crash summaries. Nothing will be sent.",
    "types": "Regenerate the project's TypeScript declarations.",
    "remove": "Disable this plugin in the manifest. Check your window grants afterwards.",
    "add": "Update the project to enable the selected plugin.",
    "version": "Increment the selected version component in capillary.json and reset lower components.",
    "release": "Build and sign with your local release defaults.",
}


def arguments(kind, value, root, session, config=None):
    if kind not in JOBS:
        raise ValueError("Unsupported operation.")
    if kind == "release":
        if value not in CHANNELS or cli.SYSTEM not in ("macos", "windows"):
            raise ValueError("Unsupported release channel or platform.")
        return ["release", str(root), "--channel", value]
    if kind == "version":
        if value not in ("major", "minor", "patch"):
            raise ValueError("Choose major, minor or patch.")
        return ["version", value, str(root)]
    if kind in ("add", "remove"):
        if value not in PLUGINS:
            raise ValueError("Unknown plugin.")
        return [kind, value, str(root)]
    if kind == "profile":
        return profiler.arguments(root, session, value, config or cli.config_for(root))
    if kind == "security-inspect":
        if value not in security.PROFILES:
            raise ValueError("Unknown review profile.")
    elif value:
        raise ValueError("Unexpected argument.")
    result = [kind, str(root)]
    if kind in INSPECTIONS:
        result = ["inspect", str(root), "--json"]
    if kind == "crashes":
        result += ["--report", str(session / (kind + ".json"))]
    return result


def confirmation(kind, value, root, config):
    detail = JOBS[kind]
    if kind == "profile":
        detail += f" Run {profiler.PRESETS[value]} isolated launches."
        if value.startswith("test-"):
            detail += f" Each launch will execute {profiler.workload(config)} with the app’s access."
        value = ""
    if kind == "release":
        detail += (" The signed app and disk image will be sent to Apple for notarization."
                   if cli.SYSTEM == "macos" else " Signing may contact the timestamp service.")
        detail += " No downloads will be published."
    if kind not in ("add", "remove", "version", "crashes"):
        detail += " Continue only if you trust this project's code."
    action = (kind.title() + " " + value).strip()
    if kind == "security-inspect":
        if not str(root).isprintable() or not config["name"].isprintable():
            raise ValueError("The project name or path cannot be displayed safely in the confirmation.")
        action = f"Inspect windows · {value.title()} review"
    return f"{action} · {config['name']} {config['version']}\n{root}\n\n{detail}"


def watch(stream, events, console=None):
    # Only an explicit debug session accepts renderer output. Ignore compiler and host noise.
    with stream:
        while line := stream.readline(20000):
            if not line.endswith(b"\n") and len(line) == 20000:
                while tail := stream.readline(20000):
                    if tail.endswith(b"\n"):
                        break
                continue
            for prefix, label in ((b"Watching for edits.", "Watching for edits"),
                                  (b"Reloaded web assets.", "Reloaded web assets"),
                                  (b"Rebuild failed.", "Rebuild failed, previous app still running")):
                if line.startswith(prefix):
                    events.append(label)
                    if console is not None:
                        level = "error" if prefix.startswith(b"Rebuild") else "watch"
                        console.append(dict(time=int(time.time()), window="SDK", level=level, message=label))
            if console is not None:
                match = re.fullmatch(rb"\[([A-Za-z][A-Za-z0-9_.-]{0,63})\] (info|log|debug|warn|error|uncaught) (.*)",
                                     line.rstrip(b"\r\n"))
                if match:
                    window, level, message = (s.decode("utf-8", "replace") for s in match.groups())
                    console.append(dict(time=int(time.time()), window=window, level=level,
                                        message=message[:512] + ("…" if len(message) > 512 else "")))


def terminate(process):
    if process.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run([str(Path(os.environ["SystemRoot"]) / "System32/taskkill.exe"), "/T", "/F", "/PID", str(process.pid)], capture_output=True)
    else:
        try:
            os.killpg(process.pid, signal.SIGINT)
        except ProcessLookupError:
            return
    try:
        process.wait(timeout=4)
    except subprocess.TimeoutExpired:
        if os.name == "nt":
            process.kill()
        else:
            os.killpg(process.pid, signal.SIGKILL)
        process.wait()


def certificates():
    if cli.SYSTEM == "macos":
        output = subprocess.check_output(["/usr/bin/security", "find-identity", "-v", "-p", "codesigning"],
                                         stderr=subprocess.DEVNULL, timeout=15, text=True)
        return sum('"Developer ID Application:' in line for line in output.splitlines())
    if cli.SYSTEM == "windows":
        script = "(Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) }).Count"
        shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        return int(subprocess.check_output([str(shell), "-NoProfile", "-NonInteractive", "-Command", script],
                                           stderr=subprocess.DEVNULL, timeout=15))
    raise ValueError("Signing requires macOS or Windows.")


class Studio:
    def __init__(self, session, first, smoke=False):
        self.session, self.smoke = session, smoke
        projects = (first, ROOT / "examples/ink", ROOT / "examples/pace",
                    ROOT / "templates/basic", ROOT / "examples/ledger")
        self.roots = list(dict.fromkeys(p.resolve() for p in projects))
        self.job = None
        self.browser = None
        self.profiles = {}
        self.security_baselines = {}
        self.capture_number = 0
        self.console = deque(maxlen=80)
        self.state = dict(revision=0, sequence=0, selected=0, sdk=cli.VERSION, platform=cli.SYSTEM,
                          blood=cli.BLOOD_VERSION, arch=platform.machine(), running="", notice="",
                          failed=False, identities=None, reports={}, history=[], logs=[],
                          directory=plugin_directory.snapshot(), live=False)
        self.refresh()

    @property
    def root(self):
        return self.roots[self.state["selected"]]

    def refresh(self):
        try:
            project = inspect(self.root)
            project["plugins"] = plugin_directory.inventory(self.root, project["config"])
        except (cli.Problem, ValueError, OSError, RecursionError) as exc:
            project = dict(path=str(self.root), error=str(exc)[:400])
        previous = self.state.get("project", {}).get("config")
        self.state["reports"].pop("security", None)
        if previous and previous["id"] != project.get("config", {}).get("id"):
            self.security_baselines.clear()
        if previous and previous != project.get("config"):
            self.state["reports"] = {}
        self.show_profiles(project.get("config", {}))
        self.state.update(project=project, projects=[dict(name=root.name, path=str(root)) for root in self.roots],
                          defaults=(Path.home() / ".config/capillary/release.json").is_file())

    def show_profiles(self, config):
        runs = self.profiles.get(self.root, [])
        self.state["profiles"] = [r for r in runs if r["appId"] == config.get("id")
                                  and r["renderer"] == config.get("renderer", "web")]

    def write(self):
        self.state["revision"] += 1
        file = self.session / "next"
        file.write_text(json.dumps(self.state, ensure_ascii=True), encoding="utf-8")
        file.replace(self.session / "state.json")
        file.write_text(str(self.state["revision"]), encoding="ascii")
        file.replace(self.session / "revision")

    def browse(self, kind, table):
        if kind == "db-close":
            self.browser = None
            self.state.pop("database", None)
            return
        if kind == "db-open":
            chosen = choose_database()
            if not chosen:
                return
            browser = Browser(chosen)
            self.state["database"] = browser.page()
            self.browser = browser
            return
        page = self.state.get("database")
        if not page or not self.browser:
            raise ValueError("Choose a database first.")
        offset = 0
        if kind == "db-next" and page["more"]:
            table, offset = page["selected"], page["offset"] + PAGE_SIZE
        elif kind == "db-back" and page["offset"]:
            table, offset = page["selected"], page["offset"] - PAGE_SIZE
        elif kind != "db-table":
            raise ValueError("Unknown page.")
        self.state["database"] = self.browser.page(table, offset)

    def create(self, value):
        config, data = builder.parse(value)
        chosen = dialog(creating=True)
        if not chosen:
            self.state.update(notice="Cancelled.")
            return
        parent = Path(chosen)
        dest = builder.destination(parent, config["name"])
        if any(root == parent or root in parent.parents for root in self.roots):
            raise ValueError("Choose a location outside the open projects.")
        if dialog(f"Create {config['name']} · {config['id']}\n{dest}\n\nWrite a new project with one window "
                  "and no permissions. Studio will open the folder without running it.") != "yes":
            self.state.update(notice="Cancelled.")
            return
        builder.create(parent, config, data)
        self.roots.append(dest)
        self.dispatch("select", "", len(self.roots)-1)
        self.state.update(notice=f"Created {dest}. Choose Run Dev to launch it.")

    def drain(self):
        for _ in range(len(self.console)):
            self.state["logs"].append(self.console.popleft())
        self.state["logs"] = self.state["logs"][-80:]

    def dispatch(self, kind, value, index, table=0, capture=0, entry=0, revision=0):
        if self.smoke and kind not in ("refresh", "select"):
            raise ValueError("Only inspection is enabled during smoke tests.")
        if kind == "stop" and self.job and self.state["running"] in ("dev", "profile"):
            terminate(self.job)
            self.complete(stopped=True)
            return
        if kind == "clear-console" and not value:
            self.console.clear()
            self.state["logs"] = []
            return
        if kind.startswith("db-") and not value and (not self.job or kind == "db-close"):
            self.browse(kind, table)
            return
        if self.job:
            raise ValueError("Finish the active task first.")
        if kind == "export-profile" and not value:
            run = next((r for r in self.state["profiles"] if r["number"] == capture), None)
            if not run or type(capture) is not int:
                raise ValueError("Choose a profile from the current project.")
            folder = dialog(exporting=True)
            self.state["notice"] = f"Saved {profiler.export(folder, run)}" if folder else "Cancelled."
            return
        if kind == "create":
            return self.create(value)
        if kind in ("open", "refresh", "select"):
            if kind == "open":
                chosen = dialog()
                if not chosen:
                    return
                root = Path(chosen).resolve()
                if root not in self.roots:
                    self.roots.append(root)
                index = self.roots.index(root)
            if kind != "refresh":
                if type(index) is not int or not 0 <= index < len(self.roots):
                    raise ValueError("Unknown project.")
                if index != self.state["selected"]:
                    self.browse("db-close", 0)
                    self.security_baselines.clear()
                    self.state.update(selected=index, reports={}, history=[], logs=[])
            self.state["reports"].pop("components", None)
            self.refresh()
            return
        if kind == "catalog" and value in ("live", "bundled"):
            live = value == "live"
            if live and dialog("Fetch the signed live plugin catalog over HTTPS? Installing a live plugin will "
                               "contact the registry again. Your project files stay local.") != "yes":
                self.state.update(notice="Cancelled.")
                return
            rows = plugin_directory.snapshot(live)
            if rows is None:
                raise ValueError("Could not verify or load the plugin catalog. The current directory is unchanged.")
            self.state.update(directory=rows, live=live, notice="Plugin directory refreshed.")
            return
        if kind == "certificates":
            self.state["identities"] = certificates()
            return
        debug = kind == "debug"
        if debug:
            kind = "dev"
        config = self.state["project"].get("config")
        if not config:
            raise ValueError("Open a valid project first.")
        if kind in ("security", "security-inspect"):
            if (value not in security.PROFILES or type(index) is not int or index != self.state["selected"]
                    or type(revision) is not int or revision <= 0 or revision != self.state["revision"]):
                raise ValueError("Choose a review profile for the current project.")
            if kind == "security":
                self.state["reports"].pop("security", None)
                self.scan_security(value)
                return
        if kind == "install-plugin" and not value:
            rows = self.state["directory"]
            if (type(index) is not int or index != self.state["selected"] or type(revision) is not int
                    or revision <= 0 or revision != self.state["revision"]
                    or type(entry) is not int or not rows or not 1 <= entry <= len(rows)):
                raise ValueError("Select a plugin from the current project’s directory.")
            selected = rows[entry - 1]
            if plugin_directory.install(self.root, config, selected, self.state["live"], dialog):
                self.state["history"] = [dict(kind="install", detail=selected["name"], started=int(time.time()),
                                              status="Completed")] + self.state["history"][:19]
                self.refresh()
                self.state.update(notice=f"{selected['name']}@{selected['version']} is installed. "
                                         "Review window permissions before use.")
            else:
                self.state.update(notice="Cancelled.")
            return
        if kind == "verify-plugins" and not value:
            if self.root.resolve() != self.root or cli.config_for(self.root) != config:
                raise ValueError("The project changed. Refresh and try again.")
            self.state["project"]["plugins"] = plugin_directory.inventory(self.root, config, verify=True)
            return
        args = arguments(kind, value, self.root, self.session, config)
        if kind == "release" and not self.state["defaults"]:
            raise ValueError("Configure local release defaults before signing.")
        prompt = confirmation(kind, value, self.root, config)
        if debug:
            prompt += ("\n\nShare renderer console messages and uncaught errors with Studio. "
                       "They can include sensitive data. The last 80 entries stay in the local session until cleared.")
        if dialog(prompt) != "yes":
            self.state.update(notice="Cancelled.")
            return
        if self.root.resolve() != self.root or cli.config_for(self.root) != config:
            raise ValueError("The project changed. Refresh and try again.")
        if kind == "profile" and value.startswith("test-"):
            # Recheck the fixed workload path after the native prompt.
            args = profiler.arguments(self.root, self.session, value, config)
        if kind == "security-inspect":
            self.state["reports"].pop("security", None)
        if kind in ("profile", "crashes"):
            (self.session / (kind + ".json")).unlink(missing_ok=True)
            self.state["reports"].pop(kind, None)
        # Keep inspector JSON separate from compiler diagnostics and watcher logs.
        report = (self.session / "windows.json").open("wb") if kind in INSPECTIONS else None
        try:
            self.job = subprocess.Popen(CLI + args, cwd=ROOT, stdin=subprocess.DEVNULL,
                                        stdout=report or (subprocess.PIPE if kind == "dev" else subprocess.DEVNULL),
                                        stderr=subprocess.DEVNULL if report else subprocess.STDOUT,
                                        start_new_session=os.name != "nt")
        finally:
            if report:
                report.close()
        self.state.update(running=kind, started=int(time.time()), detail=value)
        if kind == "dev":
            self.events = deque(maxlen=1)
            self.console = deque(maxlen=80)
            self.state.update(watcher="Building the development app", logs=[], detail="debug" if debug else "")
            self.reader = threading.Thread(target=watch, args=(self.job.stdout, self.events,
                                           self.console if debug else None), daemon=True)
            self.reader.start()

    def scan_security(self, profile, spec=None):
        report = security_centre.scan(self.root, self.state["project"]["config"], profile,
                                      self.security_baselines, spec)
        self.state["reports"]["security"] = report
        count = len(report["findings"])
        self.state["notice"] = f"Security scan complete · {count} Warden finding" + ("" if count == 1 else "s")

    def complete(self, stopped=False):
        kind = self.state["running"]
        code = self.job.returncode
        self.job = None
        if kind == "dev":
            self.reader.join(timeout=1)
            self.drain()
        failed = bool(code and not stopped)
        status = "Stopped" if stopped else f"Failed (exit {code})" if failed else "Completed"
        notice = f"{kind.title()} · {status}"
        if failed and kind == "profile":
            script = " --script " + profiler.workload(self.state["project"]["config"]) if self.state["detail"].startswith("test-") else ""
            notice += f". Check the build and first visible window. Run capillary profile{script} in the project for details."
        elif failed:
            notice += f". See capillary {kind} --help for requirements."
        self.state.update(running="", failed=failed, notice=notice)
        self.state["history"] = [dict(kind=kind, detail=self.state["detail"], started=self.state["started"],
                                     status=status)] + self.state["history"][:19]
        config = self.state["project"].get("config")
        self.refresh()
        if kind == "profile" and not (failed or stopped):
            try:
                if config != self.state["project"].get("config"):
                    raise ValueError("The project changed during measurement. Run the profile again.")
                run = profiler.capture(self.session / "profile.json", self.state, config, self.capture_number + 1)
            except (ValueError, OSError, RecursionError):
                self.state["history"][0]["status"] = "Invalid report"
                raise
            self.capture_number += 1
            history = self.profiles.setdefault(self.root, deque(maxlen=profiler.HISTORY_LIMIT))
            history.appendleft(run)
            self.show_profiles(config)
            self.state["notice"] = f"Profile #{self.capture_number} · {len(run['samples'])} launches completed"
        if kind in INSPECTIONS:
            path = self.session / "windows.json"
            try:
                if failed:
                    self.state["notice"] = "Inspection failed. Run capillary inspect in the project folder for details."
                    return
                if config != self.state["project"].get("config"):
                    raise ValueError("Project changed during inspection. Inspect again.")
                if cli.linked(path) or not path.is_file() or path.stat().st_size > 128 * 1024:
                    raise ValueError("Window declarations exceed 128 KiB.")
                report = json.loads(path.read_text(encoding="utf-8"))
                windows = report["windows"]
                if not isinstance(windows, list) or not 1 <= len(windows) <= 32:
                    raise ValueError("No readable window declarations.")
                if kind == "security-inspect":
                    self.scan_security(self.state["detail"], report)
                    return
                self.state["reports"]["components"] = components(report)
                if kind == "inspect":
                    self.state["windows"] = windows
            finally:
                path.unlink(missing_ok=True)
        if kind == "crashes":
            path = self.session / (kind + ".json")
            if path.is_file() and path.stat().st_size <= 1024 * 1024:
                self.state["reports"][kind] = summarize(kind, json.loads(path.read_text(encoding="utf-8")))
            elif not failed:
                raise ValueError("The command returned no readable report.")

    def tick(self):
        request = self.session / "request.json"
        operation = None
        try:
            if self.job and self.job.poll() is not None:
                operation = self.state["running"]
                self.complete()
            elif request.exists():
                packet = json.loads(request.read_text(encoding="utf-8"))
                request.unlink()
                self.state.update(sequence=packet["sequence"], notice="", failed=False)
                action = packet["action"]
                operation = action["kind"]
                self.dispatch(operation, action["value"], action["project"],
                              action.get("table", 0), action.get("capture", 0),
                              action.get("entry", 0), action.get("revision", 0))
            elif self.state["running"] == "dev" and (self.events or self.console):
                if self.events:
                    self.state.update(watcher=self.events.popleft())
                self.drain()
            else:
                return
        except (cli.Problem, ValueError, OSError, subprocess.SubprocessError, KeyError, TypeError, RecursionError) as exc:
            # Catalog, lock and source validation failures can include untrusted text.
            if operation in ("security", "security-inspect"):
                notice = ("Security scan failed. Refresh the project and retry. For details, run "
                          "capillary warden audit --profile production and capillary owasp audit in the project folder.")
            elif operation == "install-plugin":
                notice = ("Installation failed. Refresh the project and directory, then check the selected "
                          "release and local edits. Run the displayed CLI command with --dry-run for details.")
            else:
                notice = str(exc)[:400]
            self.state.update(failed=True, notice=notice)
        self.write()
        self.state.pop("windows", None)


def components(report):
    """Exclude control values, choices, extra fields and any program output."""
    def fields(row, keys):
        if not isinstance(row, dict):
            raise ValueError("Invalid declaration.")
        return {k: row[k] for k in keys if k in row and type(row[k]) in (str, int, bool)}

    windows = []
    for window in report["windows"]:
        item = fields(window, ("id", "title", "page", "width", "height", "visible"))
        for key in ("commands", "permissions", "states", "compute"):
            item[key] = [s for s in window.get(key, []) if isinstance(s, str)]
        for key in ("controls", "toolbar", "sidebar", "settings"):
            item[key] = [fields(control, ("id", "kind", "label", "enabled", "state", "row", "submit"))
                         for control in window.get(key, [])]
        windows.append(item)
    menu = [fields(row, ("id", "menu", "label", "key", "shift")) for row in report.get("menu", [])]
    return dict(windows=windows, menu=menu, time=int(time.time()))


def summarize(kind, data):
    if kind == "crashes":
        return [{k: row[k] for k in ("date", "cause", "version") if k in row}
                for row in data["crashes"][:100]]
    raise ValueError("Unknown report.")


def launch(args):
    first = args.project or (Path.cwd() if Path("capillary.json").is_file() else ROOT / "examples/ink")
    command = CLI + ["smoke" if args.smoke else "run", str(STUDIO)]
    if args.smoke:
        if args.snapshot:
            command += ["--snapshot", str(args.snapshot.absolute())]
        if args.appearance:
            command += ["--appearance", args.appearance]
        if args.minimum:
            command.append("--minimum")
    with tempfile.TemporaryDirectory(prefix="capillary-studio-") as folder:
        control = Studio(Path(folder), first, args.smoke)
        control.write()
        app = subprocess.Popen(command, cwd=ROOT, env=dict(os.environ, CAP_STUDIO_SESSION=folder),
                               start_new_session=os.name != "nt")
        try:
            while app.poll() is None:
                control.tick()
                time.sleep(.1)
            return app.returncode
        finally:
            if control.job:
                terminate(control.job)
            terminate(app)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path, nargs="?")
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--appearance", choices=("light", "dark"))
    parser.add_argument("--minimum", action="store_true")
    try:
        sys.exit(launch(parser.parse_args()))
    except KeyboardInterrupt:
        sys.exit(130)
