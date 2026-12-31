"""Offline scaffold checks plus an opt-in end-to-end Vite and native test."""
import contextlib
import io
from itertools import product
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import scaffolds


class ScaffoldTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="capillary-scaffold-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.app = self.root / "App Demo"

    def new(self, *args, answers=(), success=True):
        with patch("builtins.input", side_effect=answers) as prompt, \
                contextlib.redirect_stdout(io.StringIO()) as output, contextlib.redirect_stderr(output):
            result = cli.main(["new", *map(str, args)])
        self.assertEqual(result, 0 if success else 1, output.getvalue())
        self.assertEqual(prompt.call_count, len(answers))
        return output.getvalue()

    def test_noninteractive_default_and_missing_path(self):
        with patch("sys.stdin.isatty", return_value=False):
            self.assertIn("--interactive", self.new(success=False))
        self.new(self.app)
        self.assertIn('title: "App Demo"', (self.app / "src/main.blood").read_text(encoding="utf-8"))
        self.assertFalse((self.app / "package.json").exists())
        self.assertIn("already exists", self.new(self.app, "--template", "vue", success=False))

    def test_prompt_defaults_and_number(self):
        number = scaffolds.FRAMEWORKS.index("vue") + 1
        with patch("sys.stdin.isatty", return_value=True):
            self.new(answers=[str(self.app), "missing", "tally", str(number), "", "", "", ""])
        self.assertEqual(cli.config_for(self.app)["id"], "local.capillary.appdemo")
        self.assertTrue((self.app / "ui/Tally.vue").exists())

    def test_retries_invalid_answers_and_preserves_flags(self):
        output = self.new(self.app, "--interactive", answers=[
            "counter", "React", "%", "Book Club", "bad", "io.demo.club",
            "unknown", "1,notifications", "Process", "SQLite,clipboard-write",
        ])
        self.assertIn("reverse DNS", output)
        config = cli.config_for(self.app)
        self.assertEqual(config["id"], "io.demo.club")
        self.assertEqual(config["services"], {"sqlite": True})
        self.assertEqual(config["desktop"], {"notifications": True})
        self.assertIn("permissions: [.SQLite, .ClipboardWrite]", (self.app / "src/main.blood").read_text())
        self.assertIn("Book Club", (self.app / "ui/index.html").read_text(encoding="utf-8"))
        self.new(self.root / "Second", "--interactive", "--template", "counter", "--name", "Book",
                 "--id", "a.b", "--framework", "html", "--capabilities", "none", "--permissions", "none")

    def test_permissions_and_capabilities_are_independent(self):
        self.new(self.app, "--capability", "http,process", "--capability", "fs,single-instance",
                 "--host", "API.EXAMPLE.COM", "--host", "files.example.com", "--executable", "worker",
                 "--permissions", "ClipboardRead,Storage,Message", "--permission", ".HTTP,storage")
        config = cli.config_for(self.app)
        self.assertEqual(config["services"], {"http": ["api.example.com", "files.example.com"],
                                              "process": ["worker"], "fs": True})
        self.assertEqual(config["desktop"], {"singleInstance": True})
        self.assertIn("permissions: [.ClipboardRead, .Storage, .Message, .HTTP]",
                      (self.app / "src/main.blood").read_text())
        smoke = (self.app / "tests/smoke.js").read_text()
        for command in ("cap.clipboard.read", "cap.store.set", "cap.dialog.confirm"):
            self.assertNotIn(command, smoke)
        self.assertIn('"missing", null, "forbidden"', smoke)

    def test_interactive_allowlists_and_tray_use_the_selected_template(self):
        self.new(self.app, "-i", "--template", "notes", "--name", "Notes", "--id", "dev.example.notes",
                 answers=["http,process,tray", "", "*.example.com", "api.example.com,cdn.example.com",
                          "../worker", "worker", "save", "HTTP"])
        config = cli.config_for(self.app)
        self.assertEqual(config["desktop"]["tray"], {"title": "Notes", "items": ["save"]})
        self.assertEqual(config["services"], {"sqlite": True, "http": ["api.example.com", "cdn.example.com"],
                                              "process": ["worker"]})
        self.assertIn("permissions: [.SQLite, .HTTP]", (self.app / "src/main.blood").read_text())

    def test_invalid_combinations_leave_no_project(self):
        for flags in (["--capability", "tray", "--menu", "unknown"],
                      ["--capability", "http"], ["--executable", "demo"], ["--permission", "SQLite"],
                      ["--capability", "http", "--host", "*.example.com"], ["--permission", "invalid"],
                      ["--framework", "solid", "--template", "react"], ["--template", "plain", "--capability", "fs"],
                      ["--template", "notes", "--framework", "react"]):
            with self.subTest(flags=flags):
                self.new(self.app, *flags, success=False)
                self.assertFalse(self.app.exists())

    def test_preserves_required_grants_and_isolates_secondary_windows(self):
        self.new(self.app, "--template", "notes", "--permissions", "SQLite,Storage")
        self.assertIn("permissions: [.SQLite, .Storage]", (self.app / "src/main.blood").read_text())
        second = self.root / "Ink"
        self.new(second, "--template", "ink", "--permission", "ClipboardRead")
        source = (second / "src/main.blood").read_text()
        self.assertIn(".Storage, .ClipboardRead]", source)
        self.assertNotIn("ClipboardRead", source.split('id: "contrast"')[1])
        self.assertNotIn("clipboard.readText", (second / "tests/smoke.js").read_text())

    def test_template_and_framework_are_independent(self):
        for template in scaffolds.STARTERS:
            for framework in scaffolds.FRAMEWORKS:
                with self.subTest(template=template, framework=framework):
                    app = self.root / f"{template}-{framework}"
                    self.new(app, "--framework", framework, "--template", template)
                    command = '"change"' if template == "counter" else '"add"'
                    self.assertIn(command, (app / "src/main.blood").read_text())
                    self.assertIn(command, (app / "tests/smoke.js").read_text())
                    if framework == "html":
                        self.assertFalse((app / "ui").exists())
                        self.assertFalse((app / "package.json").exists())
                    else:
                        self.assertEqual(json.loads((app / "package.json").read_text())["name"], "capillary-" + framework)
                        self.assertIn(f"<title>{app.name}</title>", (app / "ui/index.html").read_text())
                        if framework in ("vue", "svelte"):
                            self.assertTrue((app / f"ui/{template.title()}.{framework}").is_file())

    def test_all_bundled_web_templates_support_extra_grants(self):
        for key, template in cli.TEMPLATES.items():
            if cli.config_for(template).get("renderer") == "native":
                continue
            with self.subTest(key=key):
                app = self.root / key
                self.new(app, "--template", key, "--permission", "ClipboardRead")
                source = (app / "src/main.blood").read_text(encoding="utf-8")
                self.assertEqual(source.count(".ClipboardRead"), 1)

    def test_no_partial_project_at_eof_or_interrupt(self):
        self.assertIn("Input ended", self.new(self.app, "--interactive", answers=[EOFError()], success=False))
        self.assertIn("Input ended", self.new(self.app, "-i", "--template", "solid",
                                              answers=["", "", "sqlite", EOFError()], success=False))
        with patch("builtins.input", side_effect=KeyboardInterrupt), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cli.main(["new", str(self.app), "--interactive"]), 130)
        self.assertFalse(self.app.exists())

    def test_vite_scaffolds_are_offline_and_pinned(self):
        for key in scaffolds.VITE:
            app = self.root / key
            with self.subTest(key=key), patch("subprocess.Popen", side_effect=AssertionError("No npm on new")):
                self.assertIn("npm ci", self.new(app, "--name", "Demo", "--template", key))
                self.assertEqual(cli.config_for(app)["name"], "Demo")
                self.assertFalse((app / "node_modules").exists())
                self.assertIn("node_modules/", (app / ".gitignore").read_text())
                self.assertTrue((app / "capillary-vite.js").is_file())
                self.assertIn('from "./capillary-vite.js"', (app / "vite.config.js").read_text())
                self.assertIn("npm run build", (app / "README.md").read_text(encoding="utf-8"))
                for path in ("ui/index.html", "web/index.html"):
                    self.assertIn("<title>Demo</title>", (app / path).read_text(encoding="utf-8"))
                self.assertEqual({p.name for p in (app / "web").iterdir()}, {"index.html", "main.js", "style.css"})
                self.assertIn("capillary.invoke", (app / "web/main.js").read_text(encoding="utf-8"))
                package = json.loads((app / "package.json").read_text())
                lock = json.loads((app / "package-lock.json").read_text(encoding="utf-8"))["packages"]
                for group in ("dependencies", "devDependencies"):
                    for name, version in package.get(group, {}).items():
                        self.assertEqual(version, lock["node_modules/" + name]["version"])
                for name, entry in lock.items():
                    if name:
                        self.assertTrue(entry["integrity"].startswith("sha512-"))
                        self.assertTrue(entry["resolved"].startswith("https://registry.npmjs.org/"))

    @unittest.skipUnless(os.environ.get("CAPILLARY_TEST_VITE") == "1" and cli.SYSTEM in ("macos", "windows"),
                         "opt in to native service tests")
    def test_generated_grants_in_the_webview(self):
        self.new(self.app, "--capability", "sqlite,fs,tray", "--permission", "SQLite")
        script = self.app / "tests/grants.js"
        script.write_text("""
const [row] = await capillary.sqlite.query("SELECT 42 AS answer");
if (row.answer !== 42) throw new Error("SQLite grant was not applied");
const denied = await capillary.fs.list("").then(() => false, e => e.code === "forbidden");
if (!denied) throw new Error("Enabled fs without a window grant");
return { sqlite: true, isolated: true };
""", encoding="utf-8")
        self.assertEqual(cli.main(["smoke", str(self.app), "--script", str(script)]), 0)

    @unittest.skipUnless(os.environ.get("CAPILLARY_TEST_VITE") == "1", "opt in to npm and desktop smoke tests")
    def test_native_preview_and_reproducible_framework_builds(self):
        npm = shutil.which("npm")
        self.assertIsNotNone(npm)
        for template, key in product(scaffolds.STARTERS, scaffolds.VITE):
            with self.subTest(template=template, key=key):
                app = self.root / f"{template}-{key}"
                self.new(app, "--template", template, "--framework", key, "--permissions", "Message,Storage")
                self.assertEqual(cli.main(["test", str(app)]), 0)
                self.assertEqual(cli.main(["smoke", str(app)]), 0)
                subprocess.run([npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=app, check=True)
                builds = []
                for _ in range(2):
                    subprocess.run([npm, "run", "build"], cwd=app, check=True)
                    self.assertTrue((app / "web/assets").is_dir())
                    builds.append({p: p.read_bytes() for p in (app / "web").rglob("*") if p.is_file()})
                self.assertEqual(*builds)
                self.assertEqual(cli.main(["smoke", str(app), "--minimum", "--appearance", "dark"]), 0)


if __name__ == "__main__":
    unittest.main()
