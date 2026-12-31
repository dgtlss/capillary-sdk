"""The private update channel and overlay ship only in dev installers."""
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli


class HotUpdates(unittest.TestCase):
    def test_installers(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for system in ("windows", "linux", "macos"):
                for mode in ("dev", "smoke", "release"):
                    with self.subTest(system=system, mode=mode), patch.object(cli, "SYSTEM", system):
                        cli.install_bridge(root, mode)
                        source = (root / "bridge.js").read_text(encoding="utf-8")
                        for marker in ("__capillaryReload", "Capillary development error", "Hot update failed"):
                            self.assertEqual(marker in source, mode == "dev")

    def test_publish_diff_outside_web_root_before_pipe_signal(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            web = root / "web"
            web.mkdir()
            (web / "old.js").touch()
            (web / "index.html").touch()
            previous = cli.stamp(web)
            (web / "nested").mkdir()
            (web / "old.js").rename(web / "nested/next.js")
            (web / ".hidden").touch()
            (web / "index.html").write_text("changed")
            files = cli.web_changes(web, previous, cli.stamp(web))
            self.assertEqual(files, ["index.html", "nested/next.js", "old.js"])
            packets = []

            class Pipe(io.BytesIO):
                def write(self, data):
                    packets.append(json.loads((root / "hot.json").read_bytes()))
                    return super().write(data)

            child = SimpleNamespace(stdin=Pipe())
            cli.send_update(child, web, 1, files=files)
            cli.send_update(child, web, 2, error="missing")
            cli.send_update(child, web, 3, files=["a.js"] * 10000)
            self.assertEqual(child.stdin.getvalue(), b"rrr")
            self.assertEqual(packets, [{"id": 1, "files": files}, {"id": 2, "error": "missing"},
                                       {"id": 3, "files": []}])
            self.assertFalse((web / "hot.json").exists())
