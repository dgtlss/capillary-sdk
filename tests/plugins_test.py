"""Exercise plugin management without running a compiler or installing dependencies."""
import argparse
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

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import plugins


class PluginTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="capillary-plugins-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.app = self.root / "Test App"
        shutil.copytree(cli.DEFAULT, self.app, ignore=shutil.ignore_patterns(".capillary"))
        self.manifest = self.app / "capillary.json"
        self.original = cli.config_for(self.app)
        self.parser = argparse.ArgumentParser()
        plugins.commands(self.parser.add_subparsers(dest="command", required=True))

    def command(self, *argv):
        args = self.parser.parse_args(list(map(str, argv)))
        with contextlib.redirect_stdout(io.StringIO()) as result:
            args.plugin_action(args)
        return result.getvalue()

    def test_builtin_round_trip_preserves_other_settings_and_window_permissions(self):
        source = self.app / "src/main.blood"
        before = source.read_bytes()
        self.command("add", "single-instance", self.app)
        for name, grant in (("sqlite", ".SQLite"), ("secure", ".Secure"), ("fs", ".FileSystem"),
                            ("notifications", ".Notifications")):
            info = self.command("add", name, self.app)
            self.assertIn(f"permissions: [{grant}]", info)
        first = self.manifest.stat().st_ino
        self.command("add", "sqlite", self.app)
        self.assertEqual(first, self.manifest.stat().st_ino)
        self.assertEqual(cli.config_for(self.app), {
            **self.original,
            "desktop": {"singleInstance": True, "notifications": True},
            "services": {"sqlite": True, "secure": True, "fs": True},
        })
        for name in ("sqlite", "secure", "fs", "notifications", "single-instance"):
            self.command("remove", name, self.app)
        self.assertEqual(cli.config_for(self.app), self.original)
        self.assertEqual(source.read_bytes(), before)

    def test_allowlists_merge_and_listing_reads_hand_edits(self):
        self.manifest.write_text(json.dumps({**self.original, "services": {"http": ["first.example"]}}))
        self.command("add", "http", self.app, "--host", "SECOND.example", "--host", "first.example")
        self.command("add", "process", self.app, "--executable", "Convert", "--executable", "Resize")
        catalog = json.loads(self.command("plugins", self.app, "--json"))["plugins"]
        self.assertEqual(catalog["http"], {"permission": ".HTTP", "enabled": True,
                                           "value": ["first.example", "second.example"]})
        self.assertEqual(catalog["process"]["permission"], ".Process")
        self.assertFalse(catalog["fs"]["enabled"])
        self.assertIn("second.example", self.command("plugins", self.app))
        self.command("remove", "http", self.app)
        self.assertEqual(cli.config_for(self.app)["services"], {"process": ["Convert", "Resize"]})

    def test_invalid_changes_leave_manifest_byte_for_byte_intact(self):
        before = self.manifest.read_bytes()
        for name, *extra in [
            ("unknown",), ("http",), ("process",), ("fs", "--host", "example.org"),
            ("http", "--host", "*.example.org"), ("http", "--host", "https://example.org"),
            ("process", "--executable", "../tool"), ("sqlite", "--executable", "tool"),
            ("./missing",), ("/outside",), ("lib/../escape",), ("lib/.hidden",),
            ("https://example.org/reading",),
        ]:
            with self.subTest(name=name, extra=extra), self.assertRaises((cli.Problem, ValueError)):
                self.command("add", name, self.app, *extra)
            self.assertEqual(self.manifest.read_bytes(), before)

    def test_package_is_staged_without_install_hooks_or_source_edits(self):
        lib = self.app / "lib/reading"
        lib.mkdir(parents=True)
        manifest = lib / "package.blood"
        manifest.write_text('Package { name: "reading", caps: [] }')
        hook = lib / "install.py"
        hook.write_text('raise RuntimeError("No hooks!")')
        deps = self.app / "src/package.blood"
        original = deps.read_bytes()
        with patch("subprocess.Popen", side_effect=AssertionError("Unexpected subprocess")):
            self.assertIn("src/package.blood", self.command("add", "./lib/reading", self.app))
            self.command("add", "lib/reading", self.app)
        self.assertEqual(deps.read_bytes(), original)
        self.assertEqual(json.loads(self.command("plugins", self.app, "--json"))["packages"], ["lib/reading"])
        with cli.locked(self.app) as output:
            workspace = cli.stage_sources(self.app, output, cli.config_for(self.app))
        self.assertEqual((workspace / "lib0/package.blood").read_bytes(), manifest.read_bytes())
        self.command("remove", "lib/reading", self.app)
        self.assertTrue(manifest.is_file() and hook.is_file())
        self.assertEqual(cli.config_for(self.app), self.original)

    def test_frontend_package_rejected(self):
        (self.app / "web/package.blood").touch()
        with self.assertRaisesRegex(cli.Problem, "frontend"):
            self.command("add", "./web", self.app)

    @unittest.skipIf(os.name == "nt", "Creating a symbolic link requires extra privileges on Windows")
    def test_links_cannot_enroll_an_external_package_or_replace_an_external_manifest(self):
        (self.root / "package.blood").touch()
        (self.app / "lib").symlink_to(self.root)
        with self.assertRaisesRegex(cli.Problem, "links"):
            self.command("add", "./lib", self.app)
        external = self.manifest.rename(self.root / "external.json")
        self.manifest.symlink_to(external)
        with self.assertRaisesRegex(cli.Problem, "links"):
            self.command("add", "sqlite", self.app)
        self.assertEqual(json.loads(external.read_text()), self.original)

    def test_project_lock_and_write_failure_leave_original_intact(self):
        before = self.manifest.read_bytes()
        with cli.locked(self.app), self.assertRaises(cli.Problem):
            self.command("add", "fs", self.app)
        with patch.object(Path, "replace", side_effect=OSError("Read only")), self.assertRaises(OSError):
            self.command("add", "fs", self.app)
        self.assertEqual(self.manifest.read_bytes(), before)

    def test_catalog_outside_a_project(self):
        with patch.object(Path, "cwd", return_value=self.root):
            self.assertIn("sqlite", self.command("plugins"))
        with self.assertRaisesRegex(cli.Problem, "No capillary.json"):
            self.command("plugins", self.root)

    def test_cli_scaffolds_notes_with_sqlite_and_can_reenable_it(self):
        project = self.root / "Field Journal"
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cli.main(["new", str(project), "--template", "notes"]), 0)
            original = cli.config_for(project)
            self.assertEqual(original["services"], {"sqlite": True})
            self.assertEqual(cli.main(["remove", "sqlite", str(project)]), 0)
            self.assertNotIn("services", cli.config_for(project))
            self.assertEqual(cli.main(["add", "sqlite", str(project)]), 0)
            self.assertEqual(cli.config_for(project), original)
        source = (project / "src/main.blood").read_text(encoding="utf-8")
        self.assertIn('title: "Field Journal"', source)
        self.assertIn("permissions: [.SQLite]", source)
        self.assertIn("<title>Field Journal</title>", (project / "web/index.html").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
