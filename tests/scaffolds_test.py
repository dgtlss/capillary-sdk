"""Offline scaffold checks plus an opt-in end-to-end Vite and native test."""
import contextlib
import io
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
        self.assertIn("--interactive", self.new(success=False))
        self.new(self.app)
        self.assertIn('title: "App Demo"', (self.app / "src/main.blood").read_text(encoding="utf-8"))
        self.assertFalse((self.app / "package.json").exists())
        self.assertIn("already exists", self.new(self.app, "--template", "vue", success=False))

    def test_prompt_defaults_and_number(self):
        number = list(cli.TEMPLATES).index("vue") + 1
        self.new("--interactive", answers=[str(self.app), "missing", str(number), "", ""])
        self.assertEqual(cli.config_for(self.app)["id"], "local.capillary.appdemo")
        self.assertTrue((self.app / "ui/Tally.vue").exists())

    def test_retries_invalid_answers_and_preserves_flags(self):
        output = self.new(self.app, "--interactive", answers=["React", "%", "Book Club", "bad", "io.demo.club"])
        self.assertIn("reverse DNS", output)
        self.assertEqual(cli.config_for(self.app)["id"], "io.demo.club")
        self.assertIn("Book Club", (self.app / "ui/index.html").read_text(encoding="utf-8"))
        self.new(self.root / "Second", "--interactive", "--template", "counter", "--name", "Book", "--id", "a.b")

    def test_no_partial_project_at_eof_or_interrupt(self):
        self.assertIn("Input ended", self.new(self.app, "--interactive", answers=[EOFError()], success=False))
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

    @unittest.skipUnless(os.environ.get("CAPILLARY_TEST_VITE") == "1", "opt in to npm and desktop smoke tests")
    def test_native_preview_and_reproducible_framework_builds(self):
        npm = shutil.which("npm")
        self.assertIsNotNone(npm)
        for key in scaffolds.VITE:
            with self.subTest(key=key):
                app = self.root / key
                self.new(app, "--template", key)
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
