"""Exercise the actual macOS smoke clock and window selection."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(sys.platform == "darwin", "macOS WebKit startup")
class StartupTests(unittest.TestCase):
    def test_phases_follow_the_requested_window(self):
        with tempfile.TemporaryDirectory() as folder:
            project = Path(folder) / "probe"
            shutil.copytree(ROOT / "tests/scalars", project, ignore=shutil.ignore_patterns(".capillary"))
            for window, expected in (("main", ["main"]), ("other", ["main", "other"])):
                with self.subTest(window=window):
                    report = Path(folder) / f"{window}.json"
                    subprocess.run([sys.executable, ROOT / "capillary", "smoke", project, "--window", window,
                                    "--script", ROOT / "tests/ready.js", "--report", report],
                                   check=True, timeout=60)
                    sample, = json.loads(report.read_text())
                    self.assertEqual(sample["result"]["window"], window)
                    self.assertCountEqual(sample["windows"], expected)
                    phases = sample["phasesMs"]
                    self.assertEqual(set(phases), {"earlyInit", "state", "appKit", "webview", "window", "navigation"})
                    for name, duration in phases.items():
                        self.assertGreater(duration, 0, name)
                    self.assertAlmostEqual(sum(phases.values()), sample["readyMs"], places=6)


if __name__ == "__main__":
    unittest.main()
