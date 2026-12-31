"""The renderer provides data only. All writes use disposable project folders."""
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
from launch import builder


def example():
    web = launch.STUDIO / "web"
    source = "const document={addEventListener(){}};\n"
    for name in ("designer.js", "builder.js"):
        source += (web / name).read_text(encoding="utf-8") + "\n"
    source += 'console.log(JSON.stringify(appData(packingExample("kit1"))));'
    return subprocess.check_output(["node", "-e", source], encoding="utf-8")


class BuilderTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.panel = launch.Studio(self.root, launch.ROOT / "templates/basic")
        self.app = dict(name="New App", id="local.example.newapp", accent="Teal", blocks=[
            dict(kind="Notes", label="Text", value="</div><script>throw 1</script>")],
            window=dict(id="main", title='A " \\ ${title} 🪟', width=500, height=320,
                        min_width=320, min_height=200, titlebar="standard", resizable=True, vibrancy=False,
                        toolbar=[dict(id="go", kind="button", action="Reset page", enabled=True,
                                      label="Reset page", value="", items=[])], sidebar=[], settings=[]))

    def create(self):
        self.panel.dispatch("create", json.dumps(self.app), 0)

    def test_strict_schema_before_picker(self):
        for change in (dict(name="../test"), dict(path="/tmp"), dict(blocks=[]), dict(name="CON"),
                       dict(window=dict(self.app["window"], width=True)),
                       dict(window=dict(self.app["window"], permissions=["Secure"])),
                       dict(window=dict(self.app["window"], titlebar="new code")),
                       dict(window=dict(self.app["window"], sidebar=self.app["window"]["toolbar"])),
                       dict(blocks=[dict(kind="HTML", label="Title", value="<script>")])):
            with self.subTest(change=change), patch("launch.dialog") as ask:
                with self.assertRaises((ValueError, launch.cli.Problem)):
                    self.panel.dispatch("create", json.dumps({**self.app, **change}), 0)
                ask.assert_not_called()
        with self.assertRaises(ValueError):
            builder.parse(" " * (builder.LIMIT + 1))

    def test_cancel_collision_and_smoke(self):
        with patch("launch.dialog", side_effect=[None, str(self.root), None]) as ask:
            self.create()
            self.create()
            self.assertIn(str(self.root / "New App"), ask.call_args.args[0])
            self.assertFalse(list(self.root.iterdir()))
        dest = self.root / "New App"
        dest.mkdir()
        (dest / "keep").write_text("existing")
        with patch("launch.dialog", return_value=str(self.root)), self.assertRaisesRegex(ValueError, "already exists"):
            self.create()
        self.assertEqual((dest / "keep").read_text(), "existing")
        self.panel.smoke = True
        with patch("launch.dialog") as ask, self.assertRaises(ValueError):
            self.create()
        ask.assert_not_called()

    def test_no_overwrite_during_confirmation(self):
        def choose(*args, **kwargs):
            if not args:
                return str(self.root)
            (self.root / "New App").mkdir()
            return "yes"
        with patch("launch.dialog", side_effect=choose), self.assertRaisesRegex(ValueError, "already exists"):
            self.create()
        self.assertFalse(list((self.root / "New App").iterdir()))

    @unittest.skipIf(sys.platform == "win32", "Creating links may require elevation")
    def test_no_links(self):
        link = self.root / "New App"
        link.symlink_to(self.root / "missing")
        with patch("launch.dialog", return_value=str(self.root)), self.assertRaises(ValueError):
            self.create()
        self.assertTrue(link.is_symlink())

    def test_new_project_inspects_and_data_stays_inert(self):
        with patch("launch.dialog", side_effect=[str(self.root), "yes"]), patch("launch.subprocess.Popen") as spawn:
            self.create()
            spawn.assert_not_called()
        dest = self.root / "New App"
        self.assertEqual(self.panel.root, dest)
        self.assertEqual(self.panel.state["project"]["config"]["version"], "0.1.0")
        self.assertNotIn("<script>throw", (dest / "web/index.html").read_text(encoding="utf-8"))
        self.assertFalse((dest / ".capillary").exists())
        result = subprocess.check_output([*launch.CLI, "inspect", dest, "--json"], encoding="utf-8")
        window, = json.loads(result)["windows"]
        self.assertEqual(window["title"], self.app["window"]["title"])
        self.assertEqual(window["permissions"], [])
        self.assertEqual(window["commands"], [])
        self.assertEqual(window["toolbar"][0]["id"], "go")

    @unittest.skipUnless(shutil.which("node"), "Node is required for the built-in example")
    def test_example(self):
        config, data = builder.parse(example())
        self.assertEqual(config["name"], "Field Kit")
        self.assertEqual(data["window"]["toolbar"][1]["action"], "Increment")
        self.assertEqual(len(data["blocks"]), 5)

    def test_debug_is_opt_in_bounded_and_cleared(self):
        with patch("launch.dialog", return_value=None) as ask, patch("launch.subprocess.Popen") as spawn:
            self.panel.dispatch("debug", "", 0)
            self.assertIn("sensitive", ask.call_args.args[0])
            spawn.assert_not_called()
        raw = b"compile private path\n[main] info hello\nRebuild failed. private\n[bad/] info skip\n[main] uncaught <script>\n"
        events = []
        launch.watch(io.BytesIO(raw), events)
        self.assertNotIn("hello", str(events))
        launch.watch(io.BytesIO(raw), events, self.panel.console)
        self.panel.drain()
        logs = self.panel.state["logs"]
        self.assertEqual([row["level"] for row in logs], ["info", "error", "uncaught"])
        self.assertNotIn("private", str(logs))
        launch.watch(io.BytesIO((b"[view] warn " + b"x"*1000 + b"\n") * 100), events, self.panel.console)
        self.panel.drain()
        self.assertEqual(len(self.panel.state["logs"]), 80)
        self.assertEqual(len(self.panel.state["logs"][0]["message"]), 513)
        self.panel.dispatch("clear-console", "", 0)
        self.assertFalse(self.panel.state["logs"])
        self.panel.state["logs"] = logs
        self.panel.dispatch("select", "", 1)
        self.assertFalse(self.panel.state["logs"])
