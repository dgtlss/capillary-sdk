"""Exercise generation publication without requiring a Blood installation."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import live_blood


class Publication(unittest.TestCase):
    def test_failed_update_leaves_published_library_unchanged(self):
        with tempfile.TemporaryDirectory() as temp:
            project = Path(temp).resolve()
            (project / "src").mkdir()
            (project / "src/package.blood").write_text('Package { name: "app" }')
            target = project / "private"
            target.mkdir()
            header = "original"

            def compile_bridge(*args, cwd):
                self.assertIn("cdylib", args)
                self.assertIn("cap_live_snapshot", (cwd / "bridge/abi.blood").read_text())
                (cwd / "Capillary.h").write_text(header)
                args[-1].write_text("library " + header)

            with patch.object(cli, "SYSTEM", "linux"), patch.object(cli, "blood", return_value="blood"), \
                    patch.object(cli, "run", side_effect=compile_bridge):
                live_blood.rebuild(project, {}, target)
                marker = target / "current"
                version = marker.read_text()
                self.assertRegex(version, "^[0-9a-f]{16}$")
                library = target / (version + ".so")
                header = "incompatible"
                with self.assertRaisesRegex(ValueError, "ABI changed"):
                    live_blood.rebuild(project, {}, target)
                header = "original"
                with patch.object(live_blood.secrets, "token_hex", return_value=version):
                    with self.assertRaises(FileExistsError):
                        live_blood.rebuild(project, {}, target)
                self.assertEqual(marker.read_text(), version)
                self.assertEqual(library.read_text(), "library original")
                live_blood.rebuild(project, {}, target)
                self.assertNotEqual(marker.read_text(), version)
                self.assertEqual(library.read_text(), "library original")

            # The next ordinary staging pass restores the standard bridge.
            with cli.locked(project) as output:
                work = cli.stage_sources(project, output, {})
                for name in ("abi.blood", "package.blood"):
                    self.assertEqual((work / "bridge" / name).read_bytes(),
                                     (cli.ROOT / "bridge" / name).read_bytes())


if __name__ == "__main__":
    unittest.main()
