"""Offline tests for managed dev setup and the manual compatibility path."""
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import onboarding
import scaffolds


class Onboarding(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.project = self.root / "my-app"
        env = patch.dict(os.environ, CAPILLARY_CACHE=str(self.root / "cache"), BLOOD="")
        env.start()
        self.addCleanup(env.stop)

    def create(self, *args, command="create"):
        with contextlib.redirect_stdout(io.StringIO()) as log, patch("subprocess.Popen") as spawn:
            self.assertEqual(cli.main([command, str(self.project), *args]), 0)
            spawn.assert_not_called()
        return log.getvalue()

    def test_create_defaults_and_manual_new(self):
        output = self.create()
        self.assertIn("dev", output)
        self.assertNotIn("npm", output)
        self.assertEqual(onboarding.settings(self.project), {"live": True, "vite": False})
        self.assertEqual(cli.config_for(self.project)["id"], "local.capillary.my-app")
        self.assertIn('hot?.accept("./main.js"', (self.project / "web/main.js").read_text())
        self.project = self.root / "Manual"
        self.create("--framework", "vue", command="new")
        self.assertEqual(onboarding.settings(self.project), {})
        self.project = self.root / "Native"
        self.create("--template", "plain")
        self.assertEqual(onboarding.settings(self.project), {"live": False, "vite": False})

    def test_create_vite_starters_and_settings_validation(self):
        for framework in scaffolds.VITE:
            self.project = self.root / framework
            log = self.create("--framework", framework)
            self.assertIn("replaces web/", log)
            self.assertNotIn("npm run build", log)
            self.assertEqual(onboarding.settings(self.project), {"live": True, "vite": True})
        for value in ('{"live":1}', '{"run":"unknown"}', '[1]', '{'):
            (self.project / "capillary.dev.json").write_text(value)
            with self.assertRaisesRegex(cli.Problem, "capillary.dev.json"):
                onboarding.settings(self.project)

    def test_missing_tools_can_be_disabled_and_explicit_override_wins(self):
        with patch.object(cli, "blood", side_effect=cli.Problem("no compiler")), \
                patch.object(shutil, "which", return_value=None), patch.object(onboarding, "install") as install:
            with self.assertRaisesRegex(cli.Problem, "no compiler"):
                onboarding.compiler(False)
            with self.assertRaisesRegex(cli.Problem, "Node.js"):
                onboarding.node_tools(False)
            with patch.dict(os.environ, BLOOD="explicit"):
                with self.assertRaisesRegex(cli.Problem, "no compiler"):
                    onboarding.compiler(True)
            install.assert_not_called()
        with patch.object(cli, "blood", return_value="local"), patch.object(cli, "run", return_value="blood 0.0.1"):
            with self.assertRaisesRegex(cli.Problem, "Set BLOOD"):
                onboarding.compiler(True)

    def test_checksum_before_extraction_and_cache_reuse(self):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w:gz") as archive:
            member = tarfile.TarInfo("blood")
            member.size = 4
            member.mode = 0o755
            archive.addfile(member, io.BytesIO(b"test"))
        payload = data.getvalue()
        digest = hashlib.sha256(payload).hexdigest()
        with patch.object(cli, "SYSTEM", "linux"), patch("urllib.request.urlopen", side_effect=[
                io.BytesIO(b"invalid"), io.BytesIO(payload)]) as fetch, contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(cli.Problem, "SHA-256 mismatch"):
                onboarding.install("compiler", "https://example.test", digest, "blood")
            self.assertFalse((onboarding.cache() / "compiler").exists())
            for _ in range(2):
                folder = onboarding.install("compiler", "https://example.test", digest, "blood")
                self.assertEqual((folder / "blood").read_bytes(), b"test")
            self.assertEqual(fetch.call_count, 2)

    def test_locked_install_once_and_repeat_after_manifest_change(self):
        self.create("--framework", "react")
        vite = self.project / "node_modules/vite/bin/vite.js"
        def install(*args, cwd):
            self.assertEqual(cwd, self.project)
            self.assertIn("--ignore-scripts", args)
            self.assertIn("ci", args)
            vite.parent.mkdir(parents=True, exist_ok=True)
            vite.touch()
        with patch.object(cli, "run", side_effect=install) as run, contextlib.redirect_stdout(io.StringIO()):
            for _ in range(2):
                self.assertEqual(onboarding.dependencies(self.project, ["npm"], True), vite)
            run.assert_called_once()
            manifest = self.project / "package.json"
            manifest.write_bytes(manifest.read_bytes() + b"\n")
            onboarding.dependencies(self.project, ["npm"], True)
            self.assertEqual(run.call_count, 2)
            lock = self.project / "package-lock.json"
            data = json.loads(lock.read_bytes())
            del data["packages"]["node_modules/vite"]["integrity"]
            for malformed in (data, [], {"packages": {"node_modules/vite": None}}):
                lock.write_text(json.dumps(malformed))
                with self.assertRaisesRegex(cli.Problem, "SHA-512"):
                    onboarding.dependencies(self.project, ["npm"], True)
            self.assertEqual(onboarding.dependencies(self.project, ["npm"], False), vite)
            self.assertEqual(run.call_count, 2)

    def test_frontend_failure_keeps_web_and_css_only_build_keeps_page(self):
        self.create("--framework", "vanilla")
        web = self.project / "web"
        previous = cli.stamp(web)
        def build(*args, **kwargs):
            destination = Path(args[args.index("--outDir") + 1])
            shutil.copytree(web, destination)
            (destination / "style.css").write_text("body { color: red }")
        with patch.object(onboarding, "node_tools", return_value=("node", ["npm"])), \
                patch.object(onboarding, "dependencies", return_value="vite"), patch.object(cli, "run") as run:
            run.side_effect = subprocess.CalledProcessError(1, "vite")
            with self.assertRaisesRegex(cli.Problem, "Vite build failed"):
                onboarding.build_frontend(self.project, web, True)
            self.assertEqual(cli.stamp(web), previous)
            run.side_effect = build
            onboarding.build_frontend(self.project, web, True)
            self.assertEqual(cli.web_changes(web, previous, cli.stamp(web)), ["style.css"])

    @unittest.skipUnless(os.environ.get("CAPILLARY_TEST_VITE") == "1", "opt in to npm and native smoke tests")
    def test_managed_vite_builds_and_stylesheet_updates(self):
        for framework in scaffolds.VITE:
            with self.subTest(framework=framework):
                self.project = self.root / framework
                self.create("--framework", framework)
                web = self.project / "web"
                onboarding.build_frontend(self.project, web, True)
                before = cli.stamp(web)
                with (self.project / "ui/style.css").open("a", encoding="utf-8") as css:
                    css.write("\noutput { color: red; }\n")
                onboarding.build_frontend(self.project, web, False)
                self.assertEqual(cli.web_changes(web, before, cli.stamp(web)), ["assets/index.css"])
                self.assertEqual(cli.main(["smoke", str(self.project)]), 0)

    def test_flags_are_explicit(self):
        with patch.object(cli, "config_for", return_value={}), patch.object(cli, "verify_platform"), \
                patch.object(onboarding, "compiler") as compiler, patch.object(cli, "develop", return_value=0) as develop:
            self.assertEqual(cli.main(["dev", str(self.root), "--no-vite", "--no-live", "--no-install", "--profile"]), 0)
            compiler.assert_called_once_with(False)
            develop.assert_called_once_with(self.root, False, vite=False, auto_install=False, profile=True)


if __name__ == "__main__":
    unittest.main()
