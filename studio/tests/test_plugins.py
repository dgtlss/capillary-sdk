"""Studio's directory projects only metadata and rejects renderer-supplied package names."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import launch
import plugin_directory


class DirectoryTests(unittest.TestCase):
    def setUp(self):
        self.entry = dict(name="@sample/chart", title="Charts", category="Charts", description="Sample",
                          platforms=["macos"], version="1.10.0", sdk="^1.2.0", license="MIT",
                          repository="https://example.org", size=456, sha256="e"*64, verified=False,
                          permissions=["HTTP"], dependencies={"@sample/data": "^1.0.0"},
                          renderer="renderer/index.js", blood="sample", commands={"plot": {"input": "i64", "output": "str"}},
                          files={"renderer/index.js": "PRIVATE SOURCE", "README.md": "PRIVATE TEXT"},
                          extra="PRIVATE FIELD")
        catalog = patch.object(plugin_directory.plugin_registry, 'catalog')
        self.catalog = catalog.start()
        self.addCleanup(catalog.stop)
        self.catalog.return_value = {
            "plugins": [self.entry, dict(self.entry, version="1.9.0")],
            "advisories": [
                dict(name=self.entry["name"], version="1.10.0", message="Review the data source."),
                dict(name=self.entry["name"], version="1.9.0", message="Old release."),
            ]
        }

    def test_session_contains_latest_metadata_only(self):
        with tempfile.TemporaryDirectory() as folder:
            panel = launch.Studio(Path(folder), launch.ROOT / "templates/basic")
            panel.refresh()
            panel.write()
            snapshot = (Path(folder) / "state.json").read_text()
        self.catalog.assert_called_once_with()
        self.assertNotIn("PRIVATE", snapshot)
        item, = json.loads(snapshot)["directory"]
        self.assertEqual(item["version"], "1.10.0")
        self.assertEqual(item["types"], ["Renderer", "Blood"])
        self.assertEqual(item["commands"], ["sample.plot"])
        self.assertEqual(item["permissions"], ["HTTP"])
        self.assertEqual(item["dependencies"], self.entry["dependencies"])
        self.assertEqual(item["advisories"], ["Review the data source."])
        self.assertFalse(item["verified"])
        for key in ("files", "renderer", "blood", "extra"):
            self.assertNotIn(key, item)

    def test_unavailable_or_oversized_catalog_is_isolated(self):
        self.entry["description"] = "x" * (256 * 1024)
        self.assertIsNone(plugin_directory.snapshot())
        self.catalog.side_effect = ValueError("PRIVATE SOURCE")
        with tempfile.TemporaryDirectory() as folder:
            panel = launch.Studio(Path(folder), launch.ROOT / "templates/basic")
            self.assertIsNone(panel.state["directory"])
            self.assertIn("config", panel.state["project"])
            self.assertNotIn("PRIVATE", json.dumps(panel.state))

    def test_scoped_plugin_cannot_be_dispatched(self):
        with tempfile.TemporaryDirectory() as folder, patch("launch.subprocess.Popen") as start:
            panel = launch.Studio(Path(folder), launch.ROOT / "templates/basic")
            for kind in ("add", "remove", "install", "publish"):
                with self.subTest(kind=kind), self.assertRaises(ValueError):
                    panel.dispatch(kind, self.entry["name"], 0)
            start.assert_not_called()
