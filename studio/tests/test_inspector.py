"""Exercise native review against the real scoped resolver and transaction."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import launch
import plugin_directory
import plugin_spec


def package(name, permission, dependencies):
    data = dict(schema=1, name=name, title=name, category="Tools", description="Sample",
                version="1.0.0", platforms=["macos", "windows", "linux"], sdk="^1.2.0",
                license="MIT", repository="https://example.org", permissions=[permission],
                dependencies=dependencies, renderer="renderer/index.js")
    return plugin_spec.entry({"plugin.json": json.dumps(data), "README.md": "PRIVATE",
                              "renderer/index.js": "throw new Error('PRIVATE')"})


class InspectorTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.session = Path(temp.name).resolve()
        self.root = self.session / "Sample"
        shutil.copytree(launch.ROOT / "templates/basic", self.root, ignore=shutil.ignore_patterns(".capillary"))
        self.manifest = self.root / "capillary.json"
        self.original = self.manifest.read_bytes()
        self.lock = self.root / "capillary.lock"
        self.source = self.root / "capillary_plugins"
        self.target = package("@sample/chart", "HTTP", {"@sample/data": "^1.0.0"})
        self.child = package("@sample/data", "SQLite", {})
        self.catalog = dict(plugins=[self.target, self.child], advisories=[
            dict(name=self.child["name"], version="1.0.0", message="Check storage")])
        catalog = patch.object(plugin_directory.plugin_registry, "catalog", return_value=self.catalog)
        self.load = catalog.start()
        self.addCleanup(catalog.stop)
        self.panel = launch.Studio(self.session, self.root)
        self.panel.write()

    def install(self):
        self.panel.dispatch("install-plugin", "", 0, entry=1, revision=self.panel.state["revision"])

    def test_exact_install_cancellation_and_inspection(self):
        with patch("launch.dialog", return_value=None) as ask:
            self.install()
            prompt = ask.call_args.args[0]
            for term in (str(self.root), "@sample/chart@1.0.0", "@sample/data@1.0.0", "HTTP",
                         "SQLite", "Check storage", "unverified publisher"):
                self.assertIn(term, prompt)
            self.assertNotIn("PRIVATE", prompt)
            self.assertEqual(self.manifest.read_bytes(), self.original)
            self.assertFalse(self.lock.exists() or self.source.exists())
            ask.return_value = "yes"
            self.install()
        self.assertEqual(json.loads(self.manifest.read_bytes()), dict(json.loads(self.original),
                         plugins={"@sample/chart": "1.0.0"}))
        self.assertEqual(len(json.loads(self.lock.read_bytes())["plugins"]), 2)
        self.panel.dispatch("verify-plugins", "", 0)
        installed = self.panel.state["project"]["plugins"]
        self.assertTrue(installed["verified"])
        self.assertEqual([p["requirement"] for p in installed["items"]], ["1.0.0", None])
        (self.source / "sample/data/renderer/index.js").write_text("PRIVATE edits")
        self.panel.dispatch("verify-plugins", "", 0)
        self.assertIn("error", self.panel.state["project"]["plugins"])
        self.assertNotIn("PRIVATE", json.dumps(self.panel.state))

    def test_renderer_cannot_select_paths_names_stale_rows_or_other_projects(self):
        with patch("launch.dialog") as ask:
            for value, index, entry, revision in [("../other", 0, 1, 1), ("@sample/chart", 0, 1, 1),
                                                  ("", 1, 1, 1), ("", 0, 0, 1), ("", 0, True, 1),
                                                  ("", 0, 3, 1), ("", 0, 1, 2)]:
                with self.assertRaises(ValueError):
                    self.panel.dispatch("install-plugin", value, index, entry=entry, revision=revision)
            self.panel.smoke = True
            with self.assertRaises(ValueError):
                self.install()
            ask.assert_not_called()

    def test_changed_inputs_do_not_install(self):
        def change_manifest(message):
            self.manifest.write_bytes(self.original + b" ")
            return "yes"

        with patch("launch.dialog", side_effect=change_manifest):
            with self.assertRaisesRegex(ValueError, "changed"):
                self.install()
        self.assertEqual(self.manifest.read_bytes(), self.original + b" ")
        self.assertFalse(self.lock.exists() or self.source.exists())
        self.catalog["plugins"][0] = package("@sample/chart", "Process", {})
        with patch("launch.dialog") as ask, self.assertRaisesRegex(ValueError, "changed"):
            self.install()
        ask.assert_not_called()

    def test_long_review_needs_all_confirmations_and_errors_are_redacted(self):
        self.catalog["advisories"][0]["message"] = "Warning " * 160
        with patch("launch.dialog", side_effect=["yes", None]) as ask:
            self.install()
        self.assertEqual(ask.call_count, 2)
        self.assertFalse(self.lock.exists() or self.source.exists())
        self.load.side_effect = ValueError("PRIVATE catalog data")
        (self.session / "request.json").write_text(json.dumps(dict(sequence=1,
            action=dict(kind="install-plugin", project=0, entry=1, revision=1, value=""))))
        self.panel.tick()
        self.assertTrue(self.panel.state["failed"])
        self.assertNotIn("PRIVATE", json.dumps(self.panel.state))

    def test_transaction_rolls_back_on_final_swap_failure(self):
        replace = Path.replace

        def fail_last(file, dest):
            if dest == self.manifest:
                raise OSError("Test interruption")
            return replace(file, dest)

        with patch("launch.dialog", return_value="yes"), patch.object(Path, "replace", fail_last), self.assertRaises(OSError):
            self.install()
        self.assertEqual(self.manifest.read_bytes(), self.original)
        self.assertFalse(self.lock.exists() or self.source.exists())

    def test_live_catalog_opt_in_and_source_fetch_after_approval_only(self):
        entries = [{k: v for k, v in row.items() if k != "files"} for row in self.catalog["plugins"]]
        self.load.return_value = dict(self.catalog, plugins=entries+[dict(self.target, version="2.0.0", retired="Old")])
        with patch("launch.dialog", return_value=None) as ask, patch("plugin_live.fetch") as fetch:
            self.panel.dispatch("catalog", "live", 0)
            self.assertFalse(self.panel.state["live"])
            self.load.assert_called_once_with()
            ask.return_value = "yes"
            self.panel.dispatch("catalog", "live", 0)
            self.load.assert_called_with("live")
            self.assertEqual(self.panel.state["directory"][0]["version"], "1.0.0")
            ask.return_value = None
            self.install()
            fetch.assert_not_called()
            ask.return_value = "yes"
            fetch.side_effect = lambda record: next(row["files"] for row in self.catalog["plugins"]
                                                   if record["name"] == row["name"])
            self.install()
            self.assertEqual(fetch.call_count, 2)
            self.load.assert_called_with("live", None)
            self.load.side_effect = ValueError("PRIVATE")
            with self.assertRaisesRegex(ValueError, "unchanged"):
                self.panel.dispatch("catalog", "live", 0)
            self.assertTrue(self.panel.state["live"])
            self.assertNotIn("PRIVATE", json.dumps(self.panel.state))

    def test_components_exclude_values_and_do_not_replace_drafts(self):
        data = launch.components(dict(windows=[dict(id="main", controls=[
            dict(id="query", value="PRIVATE", items=["PRIVATE"], kind="search", submit="find")])]))
        self.assertNotIn("PRIVATE", json.dumps(data))
        self.assertEqual(data["windows"][0]["controls"][0]["submit"], "find")
        with patch("launch.dialog", return_value="yes"):
            self.panel.dispatch("components", "", 0)
            self.panel.job.wait(timeout=60)
            self.panel.tick()
        snapshot = json.loads((self.session / "state.json").read_text())
        self.assertFalse(snapshot["failed"], snapshot["notice"])
        self.assertNotIn("windows", snapshot)
        report = snapshot["reports"]["components"]
        self.assertIn("read", report["windows"][0]["commands"])
        self.assertEqual(report["menu"][0]["id"], "reset")
        self.panel.dispatch("select", "", 1)
        self.assertNotIn("components", self.panel.state["reports"])
