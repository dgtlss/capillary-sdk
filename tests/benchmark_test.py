import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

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

    def test_statistics_reject_missing_or_invalid_measurements(self):
        for values in ([], [False], [0], [1, -1, 2], [1, float("inf")], [float("nan"), 1]):
            with self.subTest(values=values), self.assertRaises(ValueError):
                benchmark.stats(values)

    def test_regression_keeps_raw_evidence_and_limits(self):
        def run(*command, **options):
            if "--report" in command:
                sample = {"readyMs": 10, "result": {"calls": 1000, "batchSize": 32,
                                                    "roundTripUs": 15, "batchCommandUs": 2}}
                command[-1].write_text(json.dumps([sample, sample]))
            if "--json" in command:
                return '{"iterations": 100000, "nsPerCall": 222}'
            return "version"

        with tempfile.TemporaryDirectory() as tmp:
            budget, output = Path(tmp) / "limits.json", Path(tmp) / "nested/report.json"
            budget.write_text('{"nativeNs": 200}')
            args = ["benchmark.py", "--runs", "1", "--budget", str(budget), "--output", str(output)]
            with patch.object(sys, "argv", args), patch.object(benchmark.cli, "run", run), \
                    patch.object(benchmark.cli, "blood", return_value="blood"), patch("builtins.print"), \
                    patch.object(benchmark, "release_size", return_value={"installedBytes": 123}), \
                    self.assertRaisesRegex(SystemExit, "nativeNs measured 222"):
                benchmark.main()
            saved = json.loads(output.read_text())
            self.assertEqual(saved["budget"], {"nativeNs": 200})
            self.assertEqual(saved["native"][0]["nsPerCall"], 222)
            self.assertEqual(saved["regressions"], ["nativeNs measured 222, limit 200"])
