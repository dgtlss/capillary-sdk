"""Exercise the plugin author CLI with local, disposable plugin sources."""
import contextlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import plugin_registry
import plugin_spec as spec


class PluginAuthorTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="capillary-author-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.plugin = self.root / "Sample Plugin"
        self.registry = self.root / "registry"
        env = patch.dict(os.environ, CAPILLARY_PLUGIN_SIGNERS="")
        env.start()
        self.addCleanup(env.stop)

    def command(self, *args, error=None):
        with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()) as err:
            status = cli.main(["plugin", *map(str, args)])
        if error is None:
            self.assertEqual(status, 0, err.getvalue())
        else:
            self.assertEqual(status, 1, args)
            self.assertIn(error, err.getvalue())
        return out.getvalue().strip()

    def test_default_hybrid_in_current_directory_and_no_overwrite(self):
        original = Path.cwd()
        self.addCleanup(os.chdir, original)
        os.chdir(self.root)
        self.command("new", "barcode-scanner")
        path = self.root / "barcode-scanner"
        files = spec.read(path)
        manifest = spec.validate(files)
        self.assertEqual(manifest["name"], "@local/barcode-scanner")
        self.assertEqual(manifest["blood"], "local_barcode_scanner")
        self.assertEqual(manifest["commands"], {"even": {"input": "i64", "output": "bool"}})
        self.assertIn('commands: ["local_barcode_scanner.even"]', files["README.md"])
        self.assertIn('from "./bridge.js"', files["renderer/index.js"])
        self.assertNotIn("renderer/bridge.js", files)
        self.assertNotIn("test ", files["src/main.blood"])
        self.assertIn("tests/test.blood", files)
        self.command("new", "@team/barcode-scanner", error="already exists")
        self.assertEqual(spec.read(path), files)
        os.chdir(path)
        self.assertIn(spec.digest(files), self.command("check"))

    def test_invalid_inputs_never_create_sources(self):
        for name in ("../escape", "@scope/", "@bad_scope/thing", "two/names", "@a/b/c"):
            with self.subTest(name=name):
                self.command("new", name, self.plugin, error="plugin name")
                self.assertFalse(self.plugin.exists())
        self.command("new", "demo", self.plugin, "--repository", "http://example.test", error="HTTPS")
        self.assertFalse(self.plugin.exists())

    def test_starters_validate_without_executing_code(self):
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected subprocess")):
            for kind in ("renderer", "native", "blood", "hybrid"):
                folder = self.root / kind
                self.command("new", "@team/demo-tools", folder, "--type", kind,
                             "--repository", "https://example.test/plugins")
                files = spec.read(folder)
                manifest = spec.validate(files)
                self.assertEqual(manifest["repository"], "https://example.test/plugins")
                self.assertIn(spec.digest(files), self.command("check", folder))
                self.assertIn("## Usage", files["README.md"])
                self.assertIn("## Settings", files["README.md"])
                self.assertEqual("renderer/index.d.ts" in files, kind in ("renderer", "hybrid"))
                self.assertEqual("src/main.blood" in files, kind in ("blood", "hybrid"))
                self.assertEqual("tests/test.mjs" in files, kind != "blood")
                if kind == "native":
                    self.assertEqual(manifest["permissions"], ["Process"])
                    self.assertEqual(set(manifest["native"]), {"macos", "windows"})
                    for text in ("team_demo-tools", "services.process", "permissions: [.Process]"):
                        self.assertIn(text, files["README.md"])
                else:
                    self.assertEqual(manifest["permissions"], [])

    def test_long_scoped_name_fits_window_command(self):
        self.command("new", "@" + "a" * 40 + "/" + "b" * 40, self.plugin)
        manifest = spec.validate(spec.read(self.plugin))
        self.assertLessEqual(len(manifest["blood"] + ".even"), 64)

    def test_check_and_publish_skip_tests_and_preserve_immutable_version(self):
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected subprocess")):
            self.command("new", "@team/parser", self.plugin, "--type", "renderer")
            (self.plugin / "tests/test.mjs").write_text("throw Error('must never run');")
            files = spec.read(self.plugin)
            self.assertIn(spec.digest(files), self.command("check", self.plugin))
            url = urlsplit(self.command("publish", self.plugin))
            self.assertEqual(url.netloc, "github.com")
            self.assertTrue(url.path.endswith("/issues/new"))
            query = parse_qs(url.query)
            self.assertIn("@team/parser@1.0.0", query["title"][0])
            self.assertIn(spec.digest(files), query["body"][0])
            self.command("publish", self.plugin, "--registry", self.registry)
            item, = plugin_registry.catalog(self.registry)["plugins"]
            self.assertEqual(item["files"], files)
            self.assertFalse(item["verified"])
            self.command("publish", self.plugin, "--registry", self.registry, error="already exists")
            self.command("publish", self.plugin, "--key", "key", error="--registry")
            self.command("publish", self.plugin, "--registry", "https://example.test", error="local registry")

    def test_invalid_source_stops_check_test_and_publish(self):
        self.command("new", "demo", self.plugin)
        (self.plugin / "src/main.blood").unlink()
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected subprocess")):
            for command in ("check", "test", "publish"):
                self.command(command, self.plugin, error="src/main.blood")
        self.assertFalse(self.registry.exists())

    def test_no_tests_is_an_error(self):
        self.command("new", "demo", self.plugin, "--type", "renderer")
        (self.plugin / "tests/test.mjs").unlink()
        self.command("test", self.plugin, error="tests/test.mjs")

    @unittest.skipUnless(shutil.which("node"), "Node.js is required")
    def test_renderer_and_failure_status(self):
        self.command("new", "demo", self.plugin, "--type", "renderer")
        self.command("test", self.plugin)
        (self.plugin / "tests/test.mjs").write_text("process.exit(7);")
        self.command("test", self.plugin, error="exit status 7")

    def test_blood_and_generated_bridge(self):
        try:
            cli.blood()
        except cli.Problem as error:
            self.skipTest(str(error))
        for kind in ("blood", "hybrid"):
            with self.subTest(kind=kind):
                if kind == "hybrid" and not shutil.which("node"):
                    self.skipTest("Node.js is required")
                self.run_starter(kind)

    @unittest.skipUnless(cli.SYSTEM in ("macos", "windows") and shutil.which("node"),
                         "Native helpers require Node.js and a supported host")
    def test_real_native_helper(self):
        self.run_starter("native")

    def run_starter(self, kind):
        folder = self.root / kind
        self.command("new", "@team/demo-tools", folder, "--type", kind)
        before = spec.read(folder)
        self.assertIn("Tests passed", self.command("test", folder))
        self.assertEqual(spec.read(folder), before)

    def test_login_routes_without_network_or_secrets(self):
        url = "https://example.test/catalog.json"
        with patch("plugin_registry.login") as login, patch("shutil.which", return_value="/bin/gh"), \
                patch("cli.run") as run:
            self.command("login", url)
            login.assert_called_once_with(url)
            run.assert_not_called()
            self.command("login")
            run.assert_called_once_with("gh", "auth", "login", "--hostname", "github.com")
        with patch("shutil.which", return_value=None):
            self.command("login", error="GitHub CLI")

    @unittest.skipUnless(shutil.which("ssh-keygen") and os.name != "nt", "Requires OpenSSH signing")
    def test_signed_local_publication(self):
        self.command("new", "@team/demo", self.plugin)
        key = self.root / "signing-key"
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key], check=True)
        signers = self.root / "allowed_signers"
        signers.write_text("@team/demo " + key.with_suffix(".pub").read_text())
        with patch.dict(os.environ, CAPILLARY_PLUGIN_SIGNERS=str(signers)):
            self.command("publish", self.plugin, "--registry", self.registry, "--key", key)
            item, = plugin_registry.catalog(self.registry)["plugins"]
            self.assertTrue(item["verified"])
            self.assertIn("signature", item)


if __name__ == "__main__":
    unittest.main()
