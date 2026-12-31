"""Run with python3 -m unittest discover -s studio/tests."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import launch
import profiler


class ProfilerTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.session = Path(folder.name).resolve()
        self.root = self.session / "Sample"
        shutil.copytree(launch.ROOT / "templates/basic", self.root, ignore=shutil.ignore_patterns(".capillary"))
        self.panel = launch.Studio(self.session, self.root)
        self.config = self.panel.state["project"]["config"]
        self.report = dict(appId=self.config["id"], version=self.config["version"], platform=launch.cli.SYSTEM,
                           scripted=False, iterations=1, metrics={"installedBytes": 12345, "source": "private"},
                           samples=[dict(startupMs=t, cpuMs=t*2, elapsedMs=t+1,
                                         peakMemoryBytes=1024*i, extra="private")
                                    for i, t in enumerate([120, 200, 100], 1)])

    def complete(self, code=0, stopped=False):
        self.panel.state.update(running="profile", detail="", started=1234)
        self.panel.job = Mock(returncode=code)
        (self.session / "profile.json").write_text(json.dumps(self.report))
        self.panel.complete(stopped)

    def test_arguments_and_confirmation(self):
        for value, count in profiler.PRESETS.items():
            args = launch.arguments("profile", value, self.root, self.session)
            self.assertEqual(args[:5], ["profile", str(self.root), "--report", str(self.session / "profile.json"),
                                        "--repeat"])
            self.assertEqual(int(args[5]), count)
            self.assertEqual(args[6:], ["--script", str(self.root / "tests/smoke.js")] if value.startswith("test-") else [])
            text = launch.confirmation("profile", value, self.root, self.config)
            self.assertIn(f"{count} isolated", text)
            self.assertEqual("tests/smoke.js" in text, value.startswith("test-"))
        for value in ("../", "--script", "999", "test-1"):
            with self.assertRaises(ValueError):
                launch.arguments("profile", value, self.root, self.session)
        with patch("launch.dialog", return_value=None), patch("launch.subprocess.Popen") as spawn:
            self.panel.dispatch("profile", "test-5", 0)
            spawn.assert_not_called()
        (self.root / "tests/smoke.js").unlink()
        with self.assertRaisesRegex(ValueError, "Missing"):
            self.panel.dispatch("profile", "test-3", 0)
        native = dict(self.config, renderer="native")
        (self.root / "tests/smoke.json").write_text("[{}]")
        self.assertEqual(profiler.arguments(self.root, self.session, "test-3", native)[-1],
                         str(self.root / "tests/smoke.json"))

    @unittest.skipIf(sys.platform == "win32", "Symlinks may need elevated rights")
    def test_rechecks_script_after_confirmation(self):
        def swap(_):
            path = self.root / "tests/smoke.js"
            path.unlink()
            path.symlink_to(self.root / "capillary.json")
            return "yes"
        with patch("launch.dialog", side_effect=swap), patch("launch.subprocess.Popen") as spawn:
            with self.assertRaises(launch.cli.Problem):
                self.panel.dispatch("profile", "test-5", 0)
            spawn.assert_not_called()

    def test_sample_validation_and_aggregation(self):
        self.complete()
        first, = self.panel.state["profiles"]
        self.assertNotIn("private", json.dumps(first))
        self.assertNotIn("medianPhasesMs", first)
        self.assertEqual(first["metrics"], dict(installedBytes=12345, startupMs=120, peakMemoryBytes=3072,
                                                cpuMs=400, elapsedMs=201))
        for row in self.report["samples"]:
            row["phasesMs"] = dict.fromkeys(profiler.diagnostics.MAC_PHASES, row["startupMs"]/6)
        self.complete()
        self.assertEqual(self.panel.state["profiles"][0]["medianPhasesMs"]["navigation"], 20)
        self.report["samples"][0]["phasesMs"]["navigation"] = 25
        with self.assertRaisesRegex(ValueError, "Inconsistent"):
            self.complete()
        for invalid in (float("nan"), True, -1, "text", float("inf")):
            self.report["samples"][0]["cpuMs"] = invalid
            with self.assertRaisesRegex(ValueError, "Invalid"):
                self.complete()
        self.report["appId"] = "another.app"
        with self.assertRaisesRegex(ValueError, "match"):
            self.complete()
        self.assertEqual(len(self.panel.state["profiles"]), 2)

    @unittest.skipUnless(shutil.which("node"), "Node required for renderer tests")
    def test_guidance_and_chart_without_phases(self):
        self.complete()
        script = (launch.STUDIO / "web/profiler.js").read_text(encoding="utf-8")
        checks = """
const run = JSON.parse(process.argv[1]);
const base = {...run,number:0,metrics:{...run.metrics,peakMemoryBytes:run.metrics.peakMemoryBytes/2}};
const chart = launchChart(run,base);
if (chart.match(/NaN|undefined|Infinity/) || chart.includes("phase-key") || !chart.includes("unavailable"))
  throw Error("Missing phase fallback");
const advice = findings(run,base);
if (!advice.includes("Peak host RAM rose 100.0%") || !advice.includes("Launch 2 took 80.0 ms longer"))
  throw Error("Expected memory and launch guidance");
chartMetric = "cpuMs";
if (!launchChart(run,base).includes("max host cpu")) throw Error("Missing host CPU chart");
"""
        stubs = "const document={addEventListener(){}}, head=(title,select)=>title+select, esc=String, bytes=String;"
        subprocess.run(["node", "-e", stubs + script + checks, json.dumps(self.panel.state["profiles"][0])], check=True)

    def test_history_is_bounded_isolated_and_exported_by_id(self):
        for _ in range(profiler.HISTORY_LIMIT + 1):
            self.complete()
        self.complete(code=1)
        self.complete(code=-2, stopped=True)
        runs = self.panel.state["profiles"]
        self.assertEqual(len(runs), profiler.HISTORY_LIMIT)
        self.assertEqual(runs[-1]["number"], 2)
        self.panel.dispatch("select", "", 1)
        self.assertFalse(self.panel.state["profiles"])
        with patch("launch.dialog") as picker:
            with self.assertRaises(ValueError):
                self.panel.dispatch("export-profile", "", 0, capture=2)
            self.panel.dispatch("select", "", 0)
            self.assertEqual(self.panel.state["profiles"], runs)
            for value, number in (("path", 2), ("", 1), ("", -1), ("", "2")):
                with self.assertRaises(ValueError):
                    self.panel.dispatch("export-profile", value, 0, capture=number)
            picker.assert_not_called()
            picker.return_value = None
            self.panel.dispatch("export-profile", "", 0, capture=2)
            self.assertEqual(self.panel.state["notice"], "Cancelled.")
            picker.return_value = str(self.session)
            for _ in range(2):
                self.panel.dispatch("export-profile", "", 0, capture=2)
            files = list(self.session.glob("capillary-profile-*.json"))
            self.assertEqual(len(files), 2)
            for path in files:
                self.assertEqual(json.loads(path.read_text()), runs[-1])
                if sys.platform != "win32":
                    self.assertEqual(path.stat().st_mode & 0o777, 0o600)
