"""Exercise the website feed, release checks and source exports offline."""
import copy
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import check_ledger
import compare
import sources


class Instrumentation(unittest.TestCase):
    def test_process_totals_and_unavailable_energy(self):
        snapshot = "100 1500000 30000000\n90 500000 20000000"
        usage = compare.resource_usage(snapshot, {7: "WebContent"})
        self.assertEqual(usage, dict(hostBytes=100, totalBytes=190, helpers=[("WebContent", 90)],
                                     cpuMs=2, energyJ=0.05))
        self.assertIsNone(compare.resource_usage("100 1 0\n90 2 30", {7: "WebContent"})["energyJ"])
        for bad in ("100 1 20", "100 1 20\n90 0 20", "100 1 20\n90 2 -19"):
            with self.assertRaises(RuntimeError):
                compare.resource_usage(bad, {7: "WebContent"})

    def test_battery_context_omits_device_ids(self):
        sample = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=21212) 82%; discharging"
        with patch.object(compare, "output", return_value=sample):
            self.assertEqual(compare.power_state(), {"source": "Battery Power", "batteryPercent": 82})
        with patch.object(compare, "output", return_value="Now drawing from 'AC Power'"):
            self.assertEqual(compare.power_state(), {"source": "AC Power", "batteryPercent": None})
        with patch.object(compare, "output", side_effect=subprocess.TimeoutExpired("pmset", 5)):
            self.assertIsNone(compare.power_state())


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.report = json.loads((compare.HERE / "results/macos-arm64-ledger-sdk-1.1.0.json").read_text())
        self.cap = self.report["results"]["capillary"]
        self.budget = json.loads((compare.HERE / "budgets/macos-arm64-ledger.json").read_text())

    def test_snapshot_and_budget_boundaries(self):
        self.assertEqual(check_ledger.check(self.report, self.budget), [])
        limit = self.cap["summary"]["cpuMs"]["median"]
        self.assertEqual(check_ledger.check(self.report, {"cpuMs": limit}), [])
        self.assertEqual(len(check_ledger.check(self.report, {"cpuMs": limit / 2, "installedBytes": 1})), 2)
        for invalid in ({}, {"wrong": 1}, {"cpuMs": True}, {"cpuMs": float("inf")}, {"readyMs": -1}):
            with self.assertRaises(ValueError):
                check_ledger.check(self.report, invalid)

    def test_unavailable_energy_does_not_bias_a_median(self):
        self.cap["samples"][0]["energyJ"] = None
        self.cap["summary"] = compare.summarize(self.cap, "ledger")
        self.assertIsNone(self.cap["summary"]["energyJ"])
        self.assertEqual(check_ledger.check(self.report, self.budget), [])

    def test_no_partial_or_inconsistent_feed(self):
        for change in (lambda app: app["warmBuildMs"].pop(),
                       lambda app: app["samples"].pop(),
                       lambda app: app["samples"][1].update(cpuMs=float("nan")),
                       lambda app: app["samples"][2].update(totalBytes=100),
                       lambda app: app["summary"].update(energyJ=0),
                       lambda app: app["summary"].update(installedBytes=3)):
            report = copy.deepcopy(self.report)
            change(report["results"]["tauri"])
            with self.assertRaises(ValueError):
                check_ledger.check(report, self.budget)


class SourceExports(unittest.TestCase):
    def test_archives_reproduce_measured_projects_without_build_products(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            compare.fixtures(root, compare.APPS, "ledger")
            sources.export(root / "first")
            sources.export(root / "second")
            for app in compare.APPS:
                name = app + "-ledger"
                filename = name + ".zip"
                data = root / "first" / filename
                self.assertEqual(data.read_bytes(), (root / "second" / filename).read_bytes())
                with zipfile.ZipFile(data) as archive:
                    expected = {name + "/README.md", name + "/LICENSE"}
                    if app != "capillary":
                        expected.update({name + "/package.json", name + "/package-lock.json"})
                    for path in (root / app).rglob("*"):
                        if path.is_file():
                            entry = name + "/app/" + path.relative_to(root / app).as_posix()
                            self.assertEqual(archive.read(entry), path.read_bytes())
                            expected.add(entry)
                    self.assertEqual(set(archive.namelist()), expected)
                    self.assertIn(b"Counter.app", archive.read(name + "/README.md"))


if __name__ == "__main__":
    unittest.main()
