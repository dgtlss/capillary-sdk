"""Run from the SDK with python3 -m unittest discover -s studio/tests."""
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import launch


class StudioTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.session = Path(folder.name).resolve()
        self.root = self.session / "Sample App"
        shutil.copytree(launch.ROOT / "templates/basic", self.root,
                        ignore=shutil.ignore_patterns(".capillary"))
        self.panel = launch.Studio(self.session, self.root)
        self.manifest = self.root / "capillary.json"

    def test_inspection_is_read_only(self):
        self.assertFalse((self.root / ".capillary").exists())
        self.assertTrue(self.panel.state["project"]["files"])
        with self.assertRaises(ValueError):
            self.panel.dispatch("select", "", 999)
        self.assertEqual(self.panel.root, self.root)
        self.manifest.write_text("[]")
        self.panel.refresh()
        self.assertIn("error", self.panel.state["project"])

    def test_actions_are_constrained(self):
        for kind, argument in [("release","--publish"), ("check","../"),
                               ("add","lib/foo"), ("crashes","--send"), ("shell","")]:
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                launch.arguments(kind, argument, self.root, self.session)
        with patch.object(launch.cli, "SYSTEM", "macos"):
            self.assertEqual(launch.arguments("release", "beta", self.root, self.session),
                             ["release", str(self.root), "--channel", "beta"])
            self.assertIn("Apple", launch.confirmation("release", "beta", self.root,
                                                       self.panel.state["project"]["config"]))

    def test_native_cancellation_and_changed_project(self):
        self.panel.state["defaults"] = True
        with patch.object(launch.cli, "SYSTEM", "macos"), patch("launch.dialog",return_value=None) as ask, \
                patch("launch.subprocess.Popen") as spawn:
            self.panel.dispatch("build", "", 0)
            self.panel.dispatch("release", "stable", 0)
            self.assertEqual(ask.call_count, 2)
            ask.return_value = "yes"
            self.manifest.write_text(json.dumps(dict(self.panel.state["project"]["config"],version="2.0.0")))
            with self.assertRaisesRegex(ValueError, "changed"):
                self.panel.dispatch("package", "", 0)
            spawn.assert_not_called()

    def test_database_metadata_excludes_statements_and_migration_text(self):
        db = self.root / "db"
        (db / "migrations").mkdir(parents=True)
        (db / "database.json").write_text(json.dumps({
            "driver":"sqlite", "pool":{"maxOpen":2,"maxIdle":1},
            "statements":{"list":{"kind":"query","sql":"SELECT 'private'"}}
        }))
        (db / "migrations/000001_init.sql").write_text("-- private")
        self.panel.refresh()
        metadata = self.panel.state["project"]["db"]
        self.assertEqual(metadata["statements"],["list"])
        self.assertEqual(metadata["migrations"],["000001_init.sql"])
        self.assertNotIn("private",json.dumps(metadata))

    @unittest.skipUnless(shutil.which("node"), "Node required to generate the renderer export")
    def test_window_export_and_confirmed_import_round_trip(self):
        script = (launch.STUDIO / "web/designer.js").read_text()
        title = 'Design \\ " ${project} $title 🪟'
        js = """
const w = newWindow(process.argv[1]);
w.permissions = ["ClipboardWrite","Storage"];
w.commands = ["get.info"];
w.titlebar = "unified";
w.vibrancy = true;
w.settings.push({id:"theme",label:"Appearance",kind:"select",value:"Dark",items:["Dark","Light"],enabled:true});
w.toolbar.push({id:"toggle",label:"Flag",kind:"toggle",value:"true",items:[],enabled:false});
w.sidebar.push({id:"search",label:"Find",kind:"search",value:"",items:[],enabled:true});
console.log(bloodWindow(w));
"""
        snippet = subprocess.check_output(["node","-e","const document={addEventListener(){}};\n"+script+js,
                                           title],text=True)
        src = self.root / "src/main.blood"
        source = src.read_text()
        source = source[:source.index("capillary.Window {")] + snippet + source[source.index("}]\n        menu:")+1:]
        src.write_text(source)
        with patch("launch.dialog",return_value=None) as ask:
            self.panel.dispatch("inspect","",0)
            self.assertIsNone(self.panel.job)
            self.assertIn("replace",ask.call_args.args[0])
            ask.return_value = "yes"
            self.panel.dispatch("inspect","",0)
            self.panel.job.wait(timeout=60)
            self.panel.tick()
        snapshot = json.loads((self.session/"state.json").read_text())
        self.assertFalse(snapshot["failed"],snapshot["notice"])
        window, = snapshot["windows"]
        self.assertEqual(window["title"],title)
        self.assertEqual(window["permissions"],["ClipboardWrite","Storage"])
        self.assertEqual(window["settings"][0]["value"],"Dark")
        self.assertFalse(window["toolbar"][0]["enabled"])
        self.assertEqual(window["sidebar"][0]["kind"],"search")
        self.assertEqual(src.read_text(),source)
        self.assertFalse((self.session/"windows.json").exists())

    def test_real_sdk_plugin_round_trip(self):
        with patch("launch.dialog",return_value="yes"):
            for kind in ("add","remove"):
                self.panel.dispatch(kind, "sqlite", 0)
                self.panel.job.wait(timeout=15)
                self.panel.tick()
                self.assertFalse(self.panel.state["failed"],self.panel.state["notice"])
                data = json.loads(self.manifest.read_text())
                self.assertEqual(bool(data.get("services",{}).get("sqlite")),kind == "add")
                self.assertEqual(data,self.panel.state["project"]["config"])

    def test_version_and_watcher_output(self):
        with patch("launch.dialog", return_value="yes"):
            self.panel.dispatch("version", "patch", 0)
            self.panel.job.wait(timeout=15)
            self.panel.tick()
        self.assertEqual(self.panel.state["project"]["config"]["version"], "0.1.1")
        events = []
        launch.watch(io.BytesIO(b"private data\nRebuild failed. private path\nWatching for edits.\n"), events)
        self.assertEqual(events, ["Rebuild failed, previous app still running", "Watching for edits"])

    @patch.object(launch.cli, "SYSTEM", "macos")
    def test_release_receipt_uses_current_host_channel_and_version(self):
        config = self.panel.state["project"]["config"]
        folder = self.root / ".capillary/distribution/beta"
        folder.mkdir(parents=True)
        base = f"{config['name']}-{config['version']}-macos-arm64"
        metadata = dict(config, channel="beta", platform="macos", submissions={"app":"private","dmg":"private"},
                        sha256={base + ext:"0"*64 for ext in (".zip",".dmg")})
        receipt = folder / (base+".json")
        receipt.write_text(json.dumps(metadata))
        self.panel.refresh()
        self.assertEqual(self.panel.state["project"]["receipts"],{"beta":"Missing files"})
        for path in metadata["sha256"]:
            (folder / path).touch()
        self.panel.refresh()
        self.assertEqual(self.panel.state["project"]["receipts"],{"beta":"Files present"})
        self.assertNotIn("private", json.dumps(self.panel.state["project"]["receipts"]))
        receipt.write_text(json.dumps(dict(metadata,channel="nightly")))
        self.panel.refresh()
        self.assertEqual(self.panel.state["project"]["receipts"],{"beta":"Check receipt"})

    def test_inventory_and_report_filter(self):
        output = self.root / ".capillary/distribution/beta"
        output.mkdir(parents=True)
        (output / "app.zip").write_bytes(b"content")
        self.panel.refresh()
        item, = self.panel.state["project"]["builds"]
        self.assertEqual((item["channel"],item["size"]), ("Beta", 7))
        data = {"crashes":[{"date":"2026-12-30","cause":"SIGABRT","path":"private"}]}
        self.assertEqual(launch.summarize("crashes",data),[{"date":"2026-12-30","cause":"SIGABRT"}])

    @unittest.skipIf(sys.platform == "win32", "Symlinks may need elevated rights")
    def test_inspection_rejects_links(self):
        self.manifest.rename(self.session / "other.json")
        self.manifest.symlink_to(self.session / "other.json")
        self.panel.refresh()
        self.assertIn("error",self.panel.state["project"])


if __name__ == "__main__":
    unittest.main()
