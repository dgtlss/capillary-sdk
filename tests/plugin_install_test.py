"""Exercise the scoped plugin CLI with source-only local registries and offline projects."""
from contextlib import redirect_stderr, redirect_stdout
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
import plugin_install
import plugin_spec


def release(name="main", version="1.0.0", **fields):
    manifest = {
        "schema": 1, "name": "@demo/" + name, "version": version, "title": "Demo",
        "description": "Format tabular data.", "license": "MIT", "repository": "https://example.org/demo",
        "category": "Data", "platforms": ["macos", "windows", "linux"], "sdk": "^1.2.0",
        "permissions": [], "dependencies": {}, "renderer": "renderer/index.js", **fields,
    }
    return plugin_spec.entry({
        "plugin.json": json.dumps(manifest),
        "README.md": "# Demo\n\n## Usage\n\n```js\nformat(42)\n```\n\n## Settings\n\nNone.\n",
        "renderer/index.js": "export const format = value => String(value);\r\n",
        "tests/test.mjs": "throw new Error('Must never execute');\n",
    })


class InstallerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="plugin-test-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.app = self.root / "Demo App"
        shutil.copytree(cli.DEFAULT, self.app, ignore=shutil.ignore_patterns(".capillary"))
        self.manifest = self.app / "capillary.json"
        self.lock = self.app / "capillary.lock"
        self.scope = self.app / "capillary_plugins/demo"
        self.source = self.scope / "main/renderer/index.js"
        self.registry = self.root / "registry"
        self.registry.mkdir()
        self.publish(release())

    def publish(self, *items, advisories=()):
        data = {"schema": 1, "plugins": items, "advisories": advisories}
        (self.registry / "catalog.json").write_text(json.dumps(data), encoding="utf-8")

    def run_cli(self, command, *positional, flags=(), status=0):
        args = [command, *positional]
        if command != "search":
            args.append(str(self.app))
        if command not in ("remove", "plugins"):
            args.extend(["--registry", str(self.registry)])
        args.extend(flags)
        with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err, patch("sys.stdin.isatty", return_value=False):
            result = cli.main(args)
        output = out.getvalue() + err.getvalue()
        self.assertEqual(result, status, f"{args}: {output}")
        return output

    def add(self, name="main", **options):
        return self.run_cli("add", "@demo/" + name, flags=("--trust",), **options)

    def installed(self):
        return plugin_install.installed(self.app, cli.config_for(self.app))

    def snapshot(self):
        return {p.relative_to(self.app): p.read_bytes() for p in self.app.rglob("*")
                if p.is_file() and ".capillary" not in p.parts}

    def test_review_trust_permissions_and_listing(self):
        self.publish(release(permissions=["HTTP", "Secure"]))
        before = self.snapshot()
        for flags, status in (((), 1), (("--dry-run",), 0)):
            result = self.run_cli("add", "@demo/main", flags=flags, status=status)
            self.assertIn("unverified", result)
            self.assertIn("HTTP, Secure", result)
            self.assertEqual(before, self.snapshot())
        with patch("subprocess.Popen", side_effect=AssertionError("Ran an install hook")):
            self.add()
        config = json.loads(before[Path("capillary.json")])
        config["plugins"] = {"@demo/main": "^1.0.0"}
        self.assertEqual(cli.config_for(self.app), config)
        self.assertEqual(self.source.read_bytes(), release()["files"]["renderer/index.js"].encode())
        self.assertEqual(self.snapshot()[Path("src/main.blood")], before[Path("src/main.blood")])
        self.assertEqual(json.loads(self.run_cli("plugins", flags=("--json",)))["scoped"], config["plugins"])
        result = json.loads(self.run_cli("search", "tabular", flags=("--category", "data", "--json")))
        self.assertEqual(result[0]["name"], "@demo/main")
        self.assertNotIn("files", result[0])

    def test_backtracking_diamond_and_offline_removal(self):
        self.publish(release("base"), release("base", "2.0.0"),
                     release("left", dependencies={"@demo/base": "^1.0.0"}),
                     release("left", "1.1.0", dependencies={"@demo/base": "^2.0.0"}),
                     release("right", dependencies={"@demo/base": "1.0.0"}),
                     release(dependencies={"@demo/left": "^1.0.0", "@demo/right": "~1.0.0"}))
        self.add()
        self.assertEqual([(m["name"], m["version"]) for m, _ in self.installed()],
                         [("@demo/" + name, "1.0.0") for name in ("base", "left", "right", "main")])
        self.add("right")
        shutil.rmtree(self.registry)
        with patch("plugin_install._catalog", side_effect=AssertionError("Unexpected registry read")):
            self.run_cli("remove", "@demo/main")
            self.assertEqual([p.name for _, p in self.installed()], ["base", "right"])
            self.assertFalse((self.scope / "left").exists())
            self.run_cli("remove", "@demo/base", status=1)
            self.run_cli("remove", "@demo/right")
            self.assertEqual(self.installed(), [])
            self.assertNotIn("plugins", cli.config_for(self.app))

    def test_conflicts_cycles_and_incompatible_releases_leave_no_changes(self):
        before = self.snapshot()
        for items in [
            [release(dependencies={"@demo/missing": "^1.0.0"})],
            [release(dependencies={"@demo/b": "^1.0.0"}), release("b", dependencies={"@demo/main": "1.0.0"})],
            [release(dependencies={"@demo/b": "^1.0.0", "@demo/c": "1.0.0"}),
             release("b", dependencies={"@demo/c": "^2.0.0"}), release("c"), release("c", "2.0.0")],
            [release(sdk="^99.0.0")],
            [release(platforms=["windows" if cli.SYSTEM != "windows" else "linux"])],
        ]:
            self.publish(*items)
            self.assertIn("Cannot resolve", self.add(status=1))
            self.assertEqual(before, self.snapshot())

    def test_update_permissions_exact_pin_and_outdated(self):
        self.publish(release(permissions=["SQLite"]))
        self.add()
        original = self.snapshot()
        self.publish(release(permissions=["SQLite"]), release(version="1.10.0", permissions=["HTTP"]),
                     release(version="1.2.0"), release(version="2.0.0"))
        [info] = json.loads(self.run_cli("outdated", flags=("--json",)))
        self.assertEqual(info, {"name": "@demo/main", "current": "1.0.0", "wanted": "1.10.0", "latest": "2.0.0"})
        plan = self.run_cli("update", "@demo/main", status=1)
        self.assertIn("+ HTTP", plan)
        self.assertIn("- SQLite", plan)
        self.assertEqual(original, self.snapshot())
        self.run_cli("update", flags=("--trust",))
        self.assertEqual(self.installed()[0][0]["version"], "1.10.0")
        self.add("main@1.2.0")
        self.run_cli("update", flags=("--trust",))
        self.assertEqual(self.installed()[0][0]["version"], "1.2.0")

    def test_restore_requires_exact_hash_and_preserves_lock(self):
        self.add()
        before = self.snapshot()
        shutil.rmtree(self.app / "capillary_plugins")
        self.publish(release(permissions=["Process"]), release(version="1.1.0"))
        self.assertIn("SHA-256", self.run_cli("install", flags=("--locked", "--trust"), status=1))
        self.assertFalse(self.scope.exists())
        self.publish(release(), release(version="1.1.0"))
        self.run_cli("install", flags=("--locked", "--trust"))
        self.assertEqual(self.snapshot(), before)
        with patch("plugin_install._catalog", side_effect=AssertionError("Unexpected registry read")):
            self.run_cli("install", flags=("--locked",))
            self.assertEqual(self.installed()[0][0]["version"], "1.0.0")
        config = cli.config_for(self.app)
        config["plugins"]["@demo/main"] = "1.1.0"
        self.manifest.write_text(json.dumps(config))
        self.run_cli("install", flags=("--locked", "--trust"), status=1)
        self.run_cli("install", flags=("--trust",))
        self.assertEqual(self.installed()[0][0]["version"], "1.1.0")

    def test_modified_hidden_and_untracked_files_never_overwritten(self):
        self.source.parent.mkdir(parents=True)
        self.source.write_text("user data")
        self.add(status=1)
        self.run_cli("add", "@demo/main", flags=("--dry-run",), status=1)
        self.assertEqual(self.source.read_text(), "user data")
        shutil.rmtree(self.scope)
        self.add()
        self.publish(release(), release(version="1.1.0"))
        for file in (self.scope / "main/.gitignore", self.source.parent / "extra.js", self.source):
            file.write_text("user data")
            before = self.snapshot()
            self.run_cli("remove", "@demo/main", status=1)
            self.run_cli("update", flags=("--trust",), status=1)
            self.run_cli("install", flags=("--trust",), status=1)
            self.run_cli("audit", status=1)
            self.assertEqual(self.snapshot(), before)
            file.unlink()

    @unittest.skipIf(os.name == "nt", "Windows symlinks require privileges")
    def test_linked_targets_and_sources_are_rejected(self):
        outside = self.root / "outside"
        outside.mkdir()
        self.scope.parent.mkdir()
        self.scope.symlink_to(outside, target_is_directory=True)
        self.add(status=1)
        self.assertEqual(list(outside.iterdir()), [])
        self.scope.unlink()
        self.lock.symlink_to(outside / "fake")
        self.add(status=1)
        self.lock.unlink()
        self.add()
        external = self.source.rename(outside / "index.js")
        self.source.symlink_to(external)
        self.run_cli("remove", "@demo/main", status=1)
        self.assertTrue(external.is_file())
        self.assertTrue(self.source.is_symlink())

    def test_tampered_lock_rejected_offline(self):
        self.add()
        data = self.lock.read_text()
        for invalid in (data.replace("@demo/main", "@../other"),
                        data.replace('"schema": 1', '"schema": 1, "schema": 1'),
                        data.replace('"permissions": []', '"permissions": ["Process"]'),
                        data.replace('"dependencies": {}', '"dependencies": {"@demo/b": "1.0.0"}'),
                        data.replace('"sha256": "', '"sha256": "00')):
            self.lock.write_text(invalid)
            with self.assertRaises(ValueError):
                self.installed()
            self.run_cli("audit", status=1)

    def test_audit_checks_registry_advisories_hash_and_provenance(self):
        self.add()
        self.run_cli("audit")
        self.assertIn("unverified", self.run_cli("audit", flags=("--strict",), status=1))
        warning = {"name": "@demo/main", "version": "1.0.0", "message": "Upgrade to 1.0.1"}
        self.publish(release(), advisories=[warning])
        result = json.loads(self.run_cli("audit", flags=("--json",), status=1))
        self.assertIn(warning["message"], result["issues"][0])
        self.publish(release(permissions=["HTTP"]))
        self.assertIn("SHA-256", self.run_cli("audit", status=1))
        self.publish(release("other"))
        self.assertIn("missing", self.run_cli("audit", status=1))

    def test_registry_pin_and_immutable_releases(self):
        before = self.snapshot()
        self.run_cli("add", "@demo/main", flags=("--trust", "--sha256", "0" * 64), status=1)
        self.assertEqual(before, self.snapshot())
        digest = hashlib.sha256((self.registry / "catalog.json").read_bytes()).hexdigest()
        self.run_cli("add", "@demo/main", flags=("--trust", "--sha256", digest, "--version", "~1.0.0"))
        self.assertEqual(cli.config_for(self.app)["plugins"]["@demo/main"], "~1.0.0")
        before = self.snapshot()
        self.publish(release(permissions=["Process"]), release(version="1.0.1"))
        self.assertIn("SHA-256", self.run_cli("update", flags=("--trust",), status=1))
        self.assertEqual(before, self.snapshot())

    def test_project_lock_and_concurrent_edit_during_approval(self):
        with cli.locked(self.app):
            self.assertIn("Another Capillary build", self.add(status=1))
        self.add()
        self.publish(release(), release(version="1.1.0"))
        original_lock = self.lock.read_bytes()
        with patch("plugin_install._approve", side_effect=lambda args: self.source.write_text("edited during review")):
            self.run_cli("update", status=1)
        self.assertEqual(self.source.read_text(), "edited during review")
        self.assertEqual(self.lock.read_bytes(), original_lock)

    def test_invalid_names_and_overlap_cannot_escape_managed_directory(self):
        before = self.snapshot()
        for name in ("@../outside", "@demo/../outside", "@demo/main@^1", "@demo/main@1.0.0@2.0.0"):
            self.run_cli("add", name, flags=("--trust",), status=1)
        self.assertEqual(before, self.snapshot())
        config = cli.config_for(self.app)
        config["frontend"] = "capillary_plugins/demo"
        self.manifest.write_text(json.dumps(config))
        self.add(status=1)
        self.assertFalse(self.scope.exists())
        self.assertFalse(self.lock.exists())

    def test_strict_audit_detects_untracked_sources(self):
        self.add()
        (self.scope / "extra").mkdir()
        result = self.run_cli("audit", flags=("--strict",), status=1)
        self.assertIn("Untracked", result)

    def test_failure_after_source_and_lock_swaps_rolls_back_everything(self):
        self.add()
        self.publish(release(), release("base"), release(version="2.0.0", dependencies={"@demo/base": "1.0.0"}))
        before = self.snapshot()
        replace = Path.replace

        def fail_last(source, dest):
            if dest == self.manifest:
                raise OSError("simulated write failure")
            return replace(source, dest)

        with patch.object(Path, "replace", fail_last):
            self.assertIn("simulated write failure", self.add("main@2.0.0", status=1))
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.installed()[0][0]["version"], "1.0.0")


if __name__ == "__main__":
    unittest.main()
