"""Offline Electron and Tauri conversion checks and an opt-in webview round trip."""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import cli


class MigrationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="capillary-migrate-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.app = self.root / "New App"
        self.src = self.root / "Electron"
        shutil.copytree(ROOT / "tests/migrate/ping", self.src)

    def migrate(self, output=None, success=True, framework="electron", flags=()):
        args = ["migrate", framework, str(self.src), *flags]
        if output is not None:
            args.extend(["-o", str(output)])
        with patch("subprocess.Popen", side_effect=AssertionError("Started a process")), \
                patch("socket.socket", side_effect=AssertionError("Opened a socket")), \
                contextlib.redirect_stdout(io.StringIO()) as log, contextlib.redirect_stderr(log):
            status = cli.main(args)
        self.assertEqual(status, 0 if success else 1, log.getvalue())
        return log.getvalue()

    def snapshot(self):
        return {path.relative_to(self.src): path.read_bytes() if path.is_file() else None
                for path in self.src.rglob("*")}

    def test_static_inventory_is_offline_and_read_only(self):
        package = self.src / "package.json"
        package.write_text(json.dumps({
            "main": "main.cjs", "scripts": {"postinstall": "exit 1", "start": "exit 1"},
            "dependencies": {"electron-store": "1", "better-sqlite3": "2", "react": "3"},
            "optionalDependencies": {"keytar": "4"}, "devDependencies": {"electron": "5"}
        }))
        (self.src / "helper.ts").write_text("""import fs from "node:fs/promises";
import { exec } from 'child_process'
dialog.showOpenDialog({})
ipcRenderer.send('save-as', data);
// shell.openExternal('false-positive')
const text = "clipboard.readText()";
""")
        (self.src / "binding.node").touch()
        for directory in ("node_modules", ".git"):
            (self.src / directory).mkdir()
            (self.src / directory / "ignored.js").write_text("shell.openExternal('url')")
        before = self.snapshot()
        report = self.migrate()
        self.assertEqual(before, self.snapshot())
        self.assertEqual(list(self.root.iterdir()), [self.src])
        for text in ("Analysis only", "electron-store", "better-sqlite3", "keytar", "react", "SQLite",
                     "helper.ts:3", "dialog.showOpenDialog", "ipcRenderer.send save-as", "node:fs/promises",
                     "child_process", "BrowserWindow", "contextBridge", "ipcMain.handle ping", "binding.node"):
            self.assertIn(text, report)
        for text in ("clipboard.readText", "shell.openExternal", "ignored.js"):
            self.assertNotIn(text, report)

    def test_window_and_preload_bridge(self):
        before = self.snapshot()
        report = self.migrate(self.app)
        self.assertEqual(before, self.snapshot())
        self.assertIn((self.app / "MIGRATION.md").read_text(encoding="utf-8"), report)
        self.assertEqual(cli.config_for(self.app), {
            "id": "local.capillary.pingdemo", "version": "1.2.3", "name": "Ping Demo"
        })
        blood = (self.app / "src/main.blood").read_text()
        for text in ('title: "Ping & Pong"', 'page: "ui/index.html"', "width: 640", "height: 420",
                     "min_width: 360", "min_height: 260", "resizable: false", 'commands: ["ping", "save"]',
                     'capillary.ok("pong")', 'capillary.error("not_migrated"'):
            self.assertIn(text, blood)
        self.assertNotIn("permissions:", blood)
        self.assertEqual({p.name for p in self.app.rglob("*") if p.is_file()}, {
            ".gitignore", "capillary.json", "capillary.d.ts", "main.blood", "package.blood",
            "MIGRATION.md", "index.html", "renderer.js"
        })
        js = (self.app / "web/ui/renderer.js").read_text()
        self.assertIn('capillary.invoke("ping")', js)
        self.assertIn('capillary.invoke("save", { text:', js)
        self.assertNotIn("window.api", js)

    def test_direct_invokes_and_referenced_assets(self):
        (self.src / "ui/index.html").write_text("""
<link rel="stylesheet" href="./style.css"><script type="module" src="renderer.js?v=1"></script>""")
        (self.src / "ui/style.css").write_text("body { background: url('../picture.png') }")
        (self.src / "picture.png").write_bytes(b"\x00\x01")
        (self.src / "private.js").write_text("const secret = 1")
        (self.src / "ui/renderer.js").write_text("""import { ipcRenderer } from "electron";
import './other.mjs';
const example = "ipcRenderer.invoke('hidden')";
// ipcRenderer.invoke('ignored')
await ipcRenderer.invoke("read", { text: fn('a', [1,2]) });
""")
        (self.src / "ui/other.mjs").write_text("""const {ipcRenderer} = require('electron')
ipcRenderer.invoke('ping')""")
        self.migrate(self.app)
        js = (self.app / "web/ui/renderer.js").read_text()
        self.assertIn('capillary.invoke("read", { text:', js)
        self.assertIn("ipcRenderer.invoke('hidden')", js)
        self.assertIn("ipcRenderer.invoke('ignored')", js)
        self.assertNotIn('from "electron"', js)
        self.assertEqual((self.app / "web/ui/other.mjs").read_text().strip(), "capillary.invoke('ping')")
        self.assertIn('commands: ["ping", "read"]', (self.app / "src/main.blood").read_text())
        self.assertFalse((self.app / "web/private.js").exists())
        self.assertEqual((self.app / "web/picture.png").read_bytes(), b"\x00\x01")

    def test_no_guessed_grants_or_executable_interpolation(self):
        (self.src / "main.cjs").write_text("""
const win = new BrowserWindow({title:'${injection}', width: 10, show: false, minHeight: 900,
   webPreferences: {nodeIntegration: true, preload: 'preload.cjs'}});
win.loadFile('ui/index.html');
ipcMain.handle("ping", () => '$secret');
new BrowserWindow({});
""")
        js = """const {ipcRenderer} = require('electron');
ipcRenderer.invoke('safe');
ipcRenderer.invoke(dynamic);
ipcRenderer.invoke('cap.clipboard.read');
ipcRenderer.invoke('a:b');
ipcRenderer.invoke('many', 1, 2);
window.api.save('bad', 1);
window.api.ping();
"""
        (self.src / "ui/renderer.js").write_text(js)
        report = self.migrate(self.app)
        blood = (self.app / "src/main.blood").read_text()
        self.assertNotIn("$", blood)
        self.assertIn('commands: ["ping"]', blood)
        self.assertIn("not_migrated", blood)
        self.assertEqual((self.app / "web/ui/renderer.js").read_text(),
                         js.replace("window.api.ping()", 'capillary.invoke("ping")'))
        for text in ("Multiple BrowserWindow", "nodeIntegration", "Review ipcRenderer", "minimum height"):
            self.assertIn(text, report)

    def test_remote_or_escaping_page_uses_placeholder(self):
        (self.root / "secret.html").write_text("private")
        for i, call in enumerate(("loadURL('https://example.org')", "loadFile('../secret.html')",
                                  "loadFile(computePath())")):
            app = self.root / str(i)
            (self.src / "main.cjs").write_text(f"let w = new BrowserWindow(); w.{call}")
            report = self.migrate(app)
            self.assertIn("placeholder", report)
            self.assertNotIn("private", (app / "web/index.html").read_text())
            self.assertIn("commands: []", (app / "src/main.blood").read_text())

    def test_preserve_existing_files_and_reject_bad_inputs(self):
        self.app.mkdir()
        marker = self.app / "keep"
        marker.write_text("untouched")
        self.assertIn("already exists", self.migrate(self.app, success=False))
        self.assertEqual(marker.read_text(), "untouched")
        self.assertIn("outside", self.migrate(self.src / "nested/out", success=False))
        self.assertFalse((self.src / "nested").exists())
        manifest = self.src / "package.json"
        for contents in ("[]", "invalid", '{"dependencies":null}', '{"main":false}'):
            manifest.write_text(contents)
            self.migrate(self.root / "invalid", success=False)
            self.assertFalse((self.root / "invalid").exists())
        manifest.unlink()
        self.assertIn("package.json", self.migrate(success=False))

    def test_skip_links_and_protect_source_through_aliases(self):
        (self.root / "private.js").write_text("shell.openExternal('private')")
        try:
            (self.src / "linked.js").symlink_to(self.root / "private.js")
            (self.root / "alias").symlink_to(self.src, target_is_directory=True)
        except OSError:
            self.skipTest("Symbolic links unavailable")
        (self.src / "ui/index.html").write_text('<script src="../linked.js"></script>')
        self.assertIn("outside", self.migrate(self.root / "alias/output", success=False))
        report = self.migrate(self.app)
        self.assertNotIn("shell.openExternal", report)
        self.assertFalse((self.app / "web/linked.js").exists())
        manifest = self.src / "package.json"
        manifest.rename(self.root / "manifest")
        manifest.symlink_to(self.root / "manifest")
        self.assertIn("links", self.migrate(success=False))

    def test_guided_electron_compatibility_and_estimates(self):
        (self.src / "more.js").write_text("clipboard.readText(); require('node:child_process');")
        before = self.snapshot()
        with patch("builtins.input", side_effect=["", "My Port", "dev.local.port", "y", str(self.app), "yes"]):
            report = self.migrate(flags=["--guided"])
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(cli.config_for(self.app)["id"], "dev.local.port")
        self.assertEqual(cli.config_for(self.app)["name"], "My Port")
        module = self.app / "web/electron-compat.mjs"
        self.assertEqual(module.read_bytes(), (ROOT / "tools/electron-compat.mjs").read_bytes())
        size = sum(p.stat().st_size for p in (self.app / "web").rglob("*") if p.is_file())
        for text in ("Porting plan", ".ClipboardRead", ".Process", "No native permissions", "First reply",
                     "Initial serial IPC", "Host and helpers", "Installed size", "not predicted savings",
                     f"Planned web files: {size:,} bytes"):
            self.assertIn(text, report)
        self.assertNotIn("permissions:", (self.app / "src/main.blood").read_text())

    def test_guided_skip_renderer_cancel_and_eof(self):
        with patch("builtins.input", side_effect=["no", "", "", "no", "no"]):
            self.assertIn("No project created", self.migrate(self.app, flags=["-i"]))
        self.assertFalse(self.app.exists())
        with patch("builtins.input", side_effect=EOFError):
            self.assertIn("Input ended", self.migrate(self.app, success=False, flags=["-i"]))
        self.assertFalse(self.app.exists())
        with patch("builtins.input", side_effect=["no", "", "", "no", "yes"]):
            self.assertIn("placeholder", self.migrate(self.app, flags=["-i"]))
        self.assertIn("commands: []", (self.app / "src/main.blood").read_text())
        self.assertFalse((self.app / "web/ui").exists())

    def test_compat_does_not_replace_renderer_assets(self):
        (self.src / "ui/index.html").write_text('<script src="../electron-compat.mjs"></script>')
        (self.src / "electron-compat.mjs").write_text("/* existing */")
        self.assertIn("Cannot add", self.migrate(self.app, success=False, flags=["--compat"]))
        self.assertFalse(self.app.exists())

    def tauri(self):
        self.src = self.root / "Tauri"
        native = self.src / "src-tauri"
        (native / "capabilities").mkdir(parents=True)
        (native / "src").mkdir()
        (self.src / "dist").mkdir()
        (self.src / "package.json").write_text(json.dumps({
            "scripts": {"build": "exit 1"}, "dependencies": {"@tauri-apps/api": "2", "@tauri-apps/plugin-sql": "2"}
        }))
        (native / "tauri.conf.json").write_text(json.dumps({
            "productName": "Notes", "version": "1.2.3", "build": {"frontendDist": "../dist", "beforeBuildCommand": "exit 1"},
            "app": {"windows": [{"title": "Draft", "width": 625.0, "minHeight": 400, "resizable": False}, {}],
                    "security": {"capabilities": ["primary", {"identifier": "extra", "permissions": ["dialog:default"]}]}},
            "plugins": {"shell": {}}
        }))
        (native / "capabilities/default.json").write_text(json.dumps({
            "identifier": "primary", "windows": ["main"], "remote": {"urls": ["https://example.org"]},
            "permissions": ["core:window:default", {"identifier": "fs:allow-read", "allow": [{"path": "$HOME/**"}]}]
        }))
        (native / "Cargo.toml").write_text("""
[dependencies]
tauri = "2"
tauri-plugin-clipboard-manager = { version = "2" }
[dependencies.serde]
version = "1"
[build-dependencies]
tauri-build = "2"
""")
        (native / "src/lib.rs").write_text("""// #[tauri::command] fn hidden() {}
#[tauri::command]
pub async fn save(text: String) {}
fn main() { tauri::generate_handler![save]; }
""")
        (self.src / "dist/index.html").write_text('<script type="module" src="main.js"></script>')
        (self.src / "dist/main.js").write_text("""import { invoke } from '@tauri-apps/api/core';
await invoke('save', {text: 'note'});
await window.__TAURI__.core.invoke("read");
""")
        return native

    def test_tauri_scope_and_command_port(self):
        native = self.tauri()
        (native / "target").mkdir()
        (native / "target/trap.rs").write_text("#[tauri::command] fn hidden() {}")
        before = self.snapshot()
        report = self.migrate(framework="tauri")
        self.assertEqual(before, self.snapshot())
        self.assertFalse(self.app.exists())
        self.migrate(self.app, framework="tauri")
        self.assertEqual(before, self.snapshot())
        self.assertIn((self.app / "MIGRATION.md").read_text(encoding="utf-8"), report)
        for text in ("Multiple Tauri windows", "tauri-plugin-clipboard-manager", ".ClipboardRead", ".SQLite",
                     "serde", "tauri-build", "fs:allow-read", "allow/deny", "dialog:default", "remote webview",
                     "src/lib.rs:2", "Rust command save", "generate_handler", "Tauri migration", "Initial serial IPC"):
            self.assertIn(text, report)
        self.assertNotIn("hidden", report)
        self.assertNotIn("$HOME", report)
        self.assertEqual(cli.config_for(self.app)["name"], "Notes")
        source = (self.app / "src/main.blood").read_text()
        for text in ('title: "Draft"', "width: 625", "min_height: 400", "resizable: false",
                     'commands: ["read", "save"]', "not_migrated"):
            self.assertIn(text, source)
        self.assertNotIn("permissions:", source)
        script = (self.app / "web/main.js").read_text()
        self.assertIn("capillary.invoke('save', {text: 'note'})", script)
        self.assertIn('capillary.invoke("read")', script)
        self.assertNotIn("@tauri-apps", script)
        self.assertFalse((self.app / "web/src-tauri").exists())

    def test_tauri_v1_and_ambiguous_invokes(self):
        native = self.tauri()
        (native / "tauri.conf.json").write_text(json.dumps({
            "package": {"productName": "Legacy"}, "build": {"distDir": "../dist"},
            "tauri": {"allowlist": {"clipboard": {"readText": True}}, "windows": [{"title": "$injection"}]}
        }))
        script = """import { invoke } from '@tauri-apps/api/tauri';
invoke('safe'); invoke(dynamic); invoke('cap.clipboard.read'); invoke('plugin:fs|read');
"""
        (self.src / "dist/main.js").write_text(script)
        report = self.migrate(self.app, framework="tauri")
        self.assertIn("allowlist.clipboard.readText", report)
        self.assertIn("Ambiguous invoke", report)
        self.assertEqual((self.app / "web/main.js").read_text(), script)
        source = (self.app / "src/main.blood").read_text()
        self.assertIn("commands: []", source)
        self.assertIn('title: "Legacy"', source)
        self.assertNotIn("$", source)

    def test_tauri_guided_uses_reachable_calls_only(self):
        native = self.tauri()
        (self.src / "sources.ts").write_text("invoke<string>('typedOnly');")
        (native / "capabilities/more.json").write_text('[{"identifier":"tools","permissions":["shell:allow-open"]}]')
        (self.src / "dist/main.js").write_text("""
window.__TAURI__.core.invoke("safe");
window.__TAURI__.core.invoke("cap.forbidden");
window.__TAURI__.core.invoke(name);
window.__TAURI__.core.invoke("tooMany", 1, 2);
""")
        with patch("builtins.input", side_effect=["", "", "", "yes"]):
            report = self.migrate(self.app, framework="tauri", flags=["--interactive"])
        self.assertIn("invoke typedOnly", report)
        self.assertIn("shell:allow-open", report)
        self.assertIn("Port dynamic", report)
        self.assertIn('commands: ["safe"]', (self.app / "src/main.blood").read_text())
        self.assertFalse((self.app / "web/sources.ts").exists())

    def test_control_characters_and_remote_versions_do_not_escape_the_report(self):
        (self.src / "package.json").write_text(json.dumps({
            "dependencies": {"evil\n## fake\x1b[31m": "https://user:secret@example.org/pkg"},
        }))
        report = self.migrate()
        for token in ("\n## fake", "\x1b", "secret"):
            self.assertNotIn(token, report)

    def test_tauri_rejects_unsafe_files_and_destinations(self):
        native = self.tauri()
        manifest = native / "tauri.conf.json"
        (self.root / "index.html").write_text("private")
        for i, dist in enumerate(("../../", "https://example.org", ["/bad"])):
            manifest.write_text(json.dumps({"build": {"frontendDist": dist}}))
            app = self.root / str(i)
            self.assertIn("placeholder", self.migrate(app, framework="tauri"))
            self.assertNotIn("private", (app / "web/index.html").read_text())
        self.assertIn("outside", self.migrate(native / "out", success=False, framework="tauri"))
        for contents in ("invalid", '{"app":{"windows":false}}', '{"tauri":[]}'):
            manifest.write_text(contents)
            self.migrate(self.app, success=False, framework="tauri")
            self.assertFalse(self.app.exists())
        try:
            manifest.rename(self.root / "outside")
            manifest.symlink_to(self.root / "outside")
        except OSError:
            self.skipTest("Symbolic links unavailable")
        self.assertIn("links", self.migrate(self.app, success=False, framework="tauri"))

    @unittest.skipUnless(os.environ.get("CAPILLARY_TEST_MIGRATE") == "1", "opt in to desktop smoke")
    def test_native_converted_project(self):
        self.migrate(self.app)
        self.assertEqual(cli.main(["test", str(self.app)]), 0)
        self.assertEqual(cli.main(["smoke", str(self.app), "--script", str(ROOT / "tests/migrate/smoke.js")]), 0)


if __name__ == "__main__":
    unittest.main()
