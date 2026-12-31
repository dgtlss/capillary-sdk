"""Check the actual platform installers, including the WebView2 wrapper."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli


class InspectorInstaller(unittest.TestCase):
    def test_only_dev_embeds_inspector_and_window_grants(self):
        windows = [{"id": "main", "permissions": [], "commands": ["debugFixture.read"]}]
        inspector = (cli.ROOT / "renderer/inspector.js").read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for system in ("macos", "linux", "windows"):
                for mode in ("dev", "smoke", "release"):
                    with self.subTest(system=system, mode=mode), patch.object(cli, "SYSTEM", system):
                        cli.install_bridge(root, mode, windows)
                        source = (root / "bridge.js").read_text(encoding="utf-8")
                        self.assertEqual(inspector in source, mode == "dev")
                        self.assertEqual("debugFixture.read" in source, mode == "dev")


if __name__ == "__main__":
    unittest.main()
