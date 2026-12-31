"""Run the manifest checks anywhere and the two-process host probe on Windows."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import updates

APP = {"name": "Desktop Probe", "id": "dev.capillary.verify.shell", "version": "1.2.3"}
DESKTOP = {
    "documents": [{"name": "Paper & Ink", "extension": "paper", "type": "com.example.paper"},
                  {"name": "Text", "extension": "txt"}],
    "schemes": ["paper-test", "paper+edit"],
    "singleInstance": True, "drop": True, "loginItem": True, "notifications": True,
    "contextMenu": ["inspect"],
}


def package(desktop):
    manifest = updates.windows_manifest(dict(APP, desktop=desktop), updates.windows_identity(APP, "CN=Test"))
    return ET.fromstring(ET.tostring(manifest.getroot()))


def project(root):
    (root / "web").mkdir()
    (root / "src").mkdir()
    (root / "src/package.blood").write_bytes((ROOT / "tests/desktop/src/package.blood").read_bytes())
    (root / "capillary.json").write_text(json.dumps(dict(APP, desktop=DESKTOP)), encoding="utf-8")
    (root / "web/index.html").write_text("<!doctype html><title>Probe</title>", encoding="utf-8")
    (root / "src/main.blood").write_text('''namespace app
pub struct State { started: bool = false, files: str = "" }
pub fn start() -> State { State {} }
pub fn configure() -> capillary.App {
    capillary.App {
        windows: [capillary.Window { title: "Desktop Probe" }]
        menu: [capillary.MenuItem { id: "inspect", label: "Inspect" }]
    }
}
pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply
    needs { std.sys.Fs, std.sys.Env } fails { std.json.Bad } {
    if req.kind == .Started { state.started = true }
    if req.kind == .Activated && state.started && req.window.is_empty() {
        if req.name == "files" { state.files = req.data.clone() }
        if req.name == "url" && !state.files.is_empty() {
            let path = std.sys.Env.var("PROBE_URL") ?? return capillary.invalid()
            let link = req.decode<str>()?
            std.sys.Fs.write_atomic(path, link) ?? return capillary.invalid()
            ui.quit()
        }
    }
    if req.kind == .Ready {
        let path = std.sys.Env.var("PROBE_FILES") ?? return capillary.invalid()
        std.sys.Fs.write_atomic(path, state.files) ?? return capillary.invalid()
    }
    capillary.empty()
}
''', encoding="utf-8")


class WindowsDesktop(unittest.TestCase):
    def test_registration_is_opt_in(self):
        for desktop in ({}, {"documents": [], "schemes": [], "loginItem": False},
                        {"background": {"intervalSeconds": 30}, "powerEvents": True,
                         "notifications": True, "notificationClicks": True},
                        {"drop": True, "singleInstance": True, "notifications": True}):
            root = package(desktop)
            self.assertIsNone(root.find(".//{*}Extensions"))
            self.assertNotIn("desktop", root.get("IgnorableNamespaces").split())

    def test_shell_registration(self):
        root = package(DESKTOP)
        app = root.find(".//{*}Application")
        extensions = app.find("{*}Extensions")
        uap = "{http://schemas.microsoft.com/appx/manifest/uap/windows10}"
        desktop = "{http://schemas.microsoft.com/appx/manifest/desktop/windows10}"
        self.assertEqual([x.get("Category") for x in extensions],
                         ["windows.fileTypeAssociation"] * 2 + ["windows.protocol"] * 2 + ["windows.startupTask"])
        self.assertEqual([x.text for x in extensions.iter(uap + "FileType")], [".paper", ".txt"])
        self.assertEqual([x.text for x in extensions.iter(uap + "DisplayName")], ["Paper & Ink", "Text"])
        self.assertEqual([x.get("Name") for x in extensions.iter(uap + "Protocol")], DESKTOP["schemes"])
        self.assertIn("desktop", root.get("IgnorableNamespaces").split())
        start = extensions.find(desktop + "Extension")
        self.assertEqual(start.get("Executable"), app.get("Executable"))
        self.assertEqual(start.find(desktop + "StartupTask").get("Enabled"), "false")
        self.assertNotIn(b"com.example.paper", ET.tostring(root))

    @unittest.skipUnless(sys.platform == "win32", "requires Windows and WebView2")
    def test_shell_arguments_and_second_launch(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            project(root)
            subprocess.run([sys.executable, "-X", "utf8", ROOT / "capillary", "build", root], check=True)
            exe = root / ".capillary/release/Desktop Probe/Desktop Probe.exe"
            files, url = root / "files.json", root / "url.txt"
            paths = [str(root / "One 🍎.PAPER"), str(root / "Two.txt")]
            link = "PAPER-TEST://open/1?q=a%20b"
            env = dict(os.environ, PROBE_FILES=str(files), PROBE_URL=str(url))
            app = subprocess.Popen([exe, *paths, str(root / "invalid.exe"), "https://invalid/"], env=env)
            try:
                deadline = time.monotonic() + 30
                while not files.exists() and app.poll() is None and time.monotonic() < deadline:
                    time.sleep(.1)
                self.assertEqual(json.loads(files.read_text(encoding="utf-8")), paths)
                subprocess.run([exe, link], check=True, env=env, timeout=15)
                self.assertEqual(app.wait(timeout=15), 0)
                self.assertEqual(url.read_text(encoding="utf-8"), link)
            finally:
                if app.poll() is None:
                    app.kill()
                    app.wait()


if __name__ == "__main__":
    unittest.main()
