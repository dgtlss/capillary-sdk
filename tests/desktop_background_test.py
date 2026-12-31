"""Manifest checks and an opt-in real host launch with no external registrations."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import features


class DesktopBackground(unittest.TestCase):
    def test_options(self):
        for interval in (1, 60, 86400):
            features.validate({"desktop": {"background": {"intervalSeconds": interval}, "powerEvents": True}})
        for invalid in (True, False, 0, -1, 86401, 1.5, "30", None):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "intervalSeconds"):
                features.validate({"desktop": {"background": {"intervalSeconds": invalid}}})
        for invalid in ({"background": True}, {"background": {}}, {"background": {"interval": 1}},
                        {"powerEvents": 1}, {"notificationClicks": True}, {"notificationClicks": "yes"},
                        {"shortcuts": [{"menu": "sync", "key": "s", "background": 1}]}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                features.validate({"desktop": invalid})

    def test_shortcuts_still_require_a_declared_menu(self):
        config = {"desktop": {"notifications": True, "notificationClicks": True,
                              "shortcuts": [{"menu": "sync", "key": "s", "background": True}]}}
        features.validate(config)
        features.check_declarations(config, {"menu": [{"id": "sync"}]})
        with self.assertRaisesRegex(ValueError, "sync"):
            features.check_declarations(config, {"menu": []})
        self.assertEqual(features.mac_registration(config), {})

    @unittest.skipUnless(os.environ.get("CAPILLARY_TEST_BACKGROUND") == "1", "requires a graphical session")
    def test_background_reopen(self):
        import cli
        with tempfile.TemporaryDirectory(prefix="capillary-background-") as tmp:
            root = Path(tmp).resolve()
            (root / "src").mkdir()
            (root / "web").mkdir()
            shutil.copyfile(ROOT / "tests/desktop/src/package.blood", root / "src/package.blood")
            shutil.copyfile(ROOT / "tests/desktop/background.blood", root / "src/main.blood")
            (root / "web/index.html").write_text("<!doctype html><title>Probe</title>", encoding="utf-8")
            config = {"id": "dev.capillary.verify.background", "name": "Background Probe", "version": "1.0.0",
                      "desktop": {"background": {"intervalSeconds": 1}}}
            (root / "capillary.json").write_text(json.dumps(config), encoding="utf-8")
            _, host = cli.build(root, mode="dev")
            report = root / "report.json"
            env = dict(os.environ, CAP_DEV_BACKGROUND="1", PROBE_OUTPUT=str(report),
                       WEBVIEW2_USER_DATA_FOLDER=str(root / "WebView2"), XDG_DATA_HOME=str(root / "data"))
            env.pop("CAP_DEV_ROOT", None)
            subprocess.run([host], env=env, timeout=30, check=True)
            self.assertEqual(json.loads(report.read_text(encoding="utf-8")), {"intervalSeconds": 1, "windowsOpen": False})


if __name__ == "__main__":
    unittest.main()
