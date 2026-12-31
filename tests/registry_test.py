"""Offline registry integrity, trust and project integration tests."""
import argparse
import contextlib
import hashlib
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
import registry


class RegistryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="capillary-registry-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.app = self.root / "App"
        shutil.copytree(cli.DEFAULT, self.app, ignore=shutil.ignore_patterns(".capillary"))
        self.manifest = self.app / "capillary.json"
        self.before = self.manifest.read_bytes()
        self.package = "paging@1.0.0"
        self.target = self.app / "lib/paging"
        self.index = self.root / "registry/index.json"
        shutil.copytree(registry.INDEX.parent, self.index.parent)
        self.sources = self.index.parent / "paging/1.0.0"
        self.parser = argparse.ArgumentParser()
        registry.commands(self.parser.add_subparsers(dest="command", required=True))

    def command(self, *args):
        parsed = self.parser.parse_args(["registry", *map(str, args)])
        with contextlib.redirect_stdout(io.StringIO()) as output:
            parsed.registry_action(parsed)
        return output.getvalue()

    def install(self, *args):
        return self.command("install", self.package, self.app, "--trust", *args)

    def test_bundled_registry_installs_verifies_and_unregisters_without_executing_code(self):
        deps = self.app / "src/package.blood"
        original = deps.read_bytes()
        with patch("subprocess.Popen", side_effect=AssertionError("No hooks")), \
                patch.object(registry, "build_opener", side_effect=AssertionError("Offline")):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(cli.main(["registry", "list", "--json"]), 0)
            self.assertEqual(json.loads(out.getvalue()), json.loads(self.index.read_bytes()))
            self.assertIn('Dep { name: "paging" }', self.install())
            self.assertEqual(cli.config_for(self.app)["packages"], ["lib/paging"])
            self.assertEqual(deps.read_bytes(), original)
            self.assertIn("Verified", self.command("verify", self.package, self.app))
            with cli.locked(self.app) as output:
                work = cli.stage_sources(self.app, output, cli.config_for(self.app))
                self.assertEqual((work / "lib0/paging.blood").read_bytes(), (self.sources / "paging.blood").read_bytes())
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(cli.main(["remove", "lib/paging", str(self.app)]), 0)
            self.assertNotIn("packages", cli.config_for(self.app))
            self.assertTrue(self.target.exists())
            with self.assertRaisesRegex(cli.Problem, "not registered"):
                self.command("verify", self.package, self.app)

    def test_requires_explicit_trust_exact_version_and_nonexisting_target(self):
        with self.assertRaisesRegex(cli.Problem, "--trust"):
            self.command("install", self.package, self.app)
        for name in ("paging", "paging@latest", "../escape@1.0.0"):
            with self.assertRaisesRegex(cli.Problem, "exact"):
                self.command("install", name, self.app, "--trust")
        self.target.mkdir(parents=True)
        with self.assertRaisesRegex(cli.Problem, "overwrite"):
            self.install()
        self.assertEqual(self.manifest.read_bytes(), self.before)

    def test_local_source_is_pinned_and_unlisted_files_are_ignored(self):
        (self.sources / "install.py").write_text("raise RuntimeError()")
        with self.assertRaisesRegex(cli.Problem, "SHA-256 mismatch"):
            self.install("--index", self.index, "--sha256", "0" * 64)
        self.install("--index", self.index, "--sha256", hashlib.sha256(self.index.read_bytes()).hexdigest())
        self.assertFalse((self.target / "install.py").exists())
        extra = self.target / "extra.blood"
        extra.touch()
        with self.assertRaisesRegex(cli.Problem, "Unexpected"):
            self.command("verify", self.package, self.app)
        extra.unlink()
        (self.target / "paging.blood").write_bytes(b"edited")
        with self.assertRaisesRegex(cli.Problem, "SHA-256 mismatch"):
            self.command("verify", self.package, self.app)

    def test_invalid_bytes_and_mismatched_identity_cannot_register(self):
        source = self.sources / "package.blood"
        source.write_bytes(b'Package { name: "other", version: "1.0.0" }')
        with self.assertRaisesRegex(cli.Problem, "SHA-256 mismatch"):
            self.install("--index", self.index)
        index = json.loads(self.index.read_bytes())
        index["packages"][0]["files"]["package.blood"] = hashlib.sha256(source.read_bytes()).hexdigest()
        self.index.write_text(json.dumps(index))
        with self.assertRaisesRegex(cli.Problem, "indexed name"):
            self.install("--index", self.index)
        self.assertFalse(self.target.exists())
        self.assertEqual(self.manifest.read_bytes(), self.before)

    def test_rejects_invalid_metadata_paths_hooks_and_device_names(self):
        valid = json.loads(self.index.read_bytes())["packages"][0]
        bad = [{"name": name} for name in ("../other", "app", "con", "a/b", "A", None)]
        bad += [{"files": {**valid["files"], file: "0" * 64}}
                for file in ("install.sh", "../other.blood", "sub/x.blood", "A.blood", "nul.blood", "workspace.blood")]
        bad += [{"description": "escape\x1b"}, {"version": "1.2"}, {"install": "cmd"}, {"files": None}]
        for fields in bad:
            with self.subTest(fields=fields), self.assertRaises(cli.Problem):
                self.index.write_text(json.dumps({"format": 1, "packages": [{**valid, **fields}]}))
                self.command("list", "--index", self.index)
        self.index.write_text('{"format": 1, "packages": [], "packages": []}')
        with self.assertRaisesRegex(cli.Problem, "Duplicate"):
            self.command("list", "--index", self.index)
        self.index.write_bytes(b" " * (registry.MAX_FILE + 1))
        with self.assertRaisesRegex(cli.Problem, "exceeds"):
            self.command("list", "--index", self.index)

    def test_linked_sources_and_targets(self):
        if os.name == "nt":
            self.skipTest("Symlinks require extra privileges on Windows")
        source = self.sources / "paging.blood"
        external = source.rename(self.root / "external")
        source.symlink_to(external)
        with self.assertRaisesRegex(cli.Problem, "links"):
            self.install("--index", self.index)
        (self.app / "lib").symlink_to(self.root)
        with self.assertRaisesRegex(cli.Problem, "links"):
            self.install()
        self.assertFalse((self.root / "paging").exists())
        self.assertEqual(self.manifest.read_bytes(), self.before)

    def test_failed_registration_rolls_back_and_respects_project_lock(self):
        with cli.locked(self.app), self.assertRaises(cli.Problem):
            self.install()
        with patch.object(Path, "replace", side_effect=OSError("read only")), self.assertRaises(OSError):
            self.install()
        self.assertFalse(self.target.exists())
        self.assertEqual(self.manifest.read_bytes(), self.before)
        self.manifest.write_text(json.dumps({**json.loads(self.before), "frontend": "lib"}))
        with self.assertRaisesRegex(cli.Problem, "frontend"):
            self.install()
        self.assertFalse(self.target.exists())

    def test_https_requires_an_index_pin_and_never_follows_redirects(self):
        base = "https://example.test/registry/"
        url = base + "index.json"
        digest = hashlib.sha256(self.index.read_bytes()).hexdigest()
        with patch.object(registry, "build_opener") as opener:
            for index in (url, "http://example.test/index.json", "https://name@example.test/index.json",
                          "https://example.test/index.json?q=1", "file:///tmp/index.json"):
                with self.subTest(index=index), self.assertRaises(cli.Problem):
                    self.install("--index", index)
            opener.assert_not_called()

            def response(address, timeout):
                self.assertEqual(timeout, 15)
                self.assertTrue(address.startswith(base))
                result = io.BytesIO((self.index.parent / address[len(base):]).read_bytes())
                result.status = 200
                return result

            client = opener.return_value
            client.open.side_effect = response
            with self.assertRaisesRegex(cli.Problem, "SHA-256 mismatch"):
                self.install("--index", url, "--sha256", "0" * 64)
            self.assertEqual(client.open.call_count, 1)
            self.install("--index", url, "--sha256", digest)
            self.assertEqual(client.open.call_count, 4)
            self.assertIsNone(opener.call_args.args[0].redirect_request(None))
            self.assertIn("Verified", self.command("verify", self.package, self.app))


if __name__ == "__main__":
    unittest.main()
