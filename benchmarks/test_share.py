"""Check the publication data independently of the macOS app launches."""
import csv
import json
from pathlib import Path
import tempfile
import unittest

import share


class ShareTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.output = Path(self.folder.name)
        self.ledger = share.load(share.HERE / "results/macos-arm64-ledger-5-release.json", "ledger")
        self.counter = share.load(share.HERE / "results/macos-arm64-counter-5-release.json", "counter-background")

    def test_export_matches_measured_runs(self):
        dest = self.output / "results.csv"
        share.write_csv(dest, [self.ledger, self.counter])
        with dest.open() as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 48)
        for row in rows:
            data = self.ledger if row["workload"] == "ledger" else self.counter
            app = data["results"][row["framework"]]
            key = row["metric"]
            if key == "installedBytes":
                self.assertEqual(int(row["median"]), app[key])
                self.assertEqual(row["samples"], "1")
            else:
                self.assertEqual(row["samples"], "5" if key == "warmBuildMs" else "15")
                scale = 2**20 if key.endswith("Bytes") else 1
                for name in ("median", "min", "max"):
                    self.assertEqual(float(row[name]) * scale, app["summary"][key][name])
        self.assertLessEqual(len(share.caption(self.ledger)), 280)

    def test_refuse_inconsistent_data(self):
        dest = self.output / "ledger.json"
        results = self.ledger["results"]
        results["electron"]["summary"]["queryUs"]["median"] = 0
        with self.assertRaisesRegex(ValueError, "disagrees"):
            share.measure(results["electron"], "queryUs")
        results["tauri"]["samples"][0]["hostBytes"] += 1
        dest.write_text(json.dumps(self.ledger))
        with self.assertRaisesRegex(ValueError, "combined memory"):
            share.load(dest, "ledger")
        results["capillary"]["samples"].pop()
        dest.write_text(json.dumps(self.ledger))
        with self.assertRaisesRegex(ValueError, "Unbalanced"):
            share.load(dest, "ledger")


if __name__ == "__main__":
    unittest.main()
