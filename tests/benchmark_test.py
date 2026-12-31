import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import benchmark


class Budgets(unittest.TestCase):
    def test_medians_and_installed_bytes(self):
        summary = {key: benchmark.stats([2,3,900]) for key in benchmark.TIMINGS}
        summary["release"] = {"counter":{"installedBytes":300}}
        self.assertFalse(benchmark.regressions(summary, {"batchCommandUs":3, "installedBytes":300}))
        self.assertEqual(len(benchmark.regressions(summary, {"nativeNs":2, "installedBytes":299})),2)

    def test_refuse_invalid_budgets(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "budget.json"
            for value in ({}, {"readyMs":False}, {"size":32}, {"nativeNs":float("nan")}, {"readyMs":0}):
                path.write_text(json.dumps(value))
                with self.assertRaises(ValueError):
                    benchmark.limits(path)
