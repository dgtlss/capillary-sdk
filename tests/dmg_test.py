"""Check the disk image workflow without a signing identity or a mounted disk."""
import contextlib
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import dmg


class ImageTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.app = Path(temp.name).resolve() / "My App.app"
        self.app.mkdir()
        self.output = self.app.with_suffix(".dmg")
        self.output.write_bytes(b"original")
        self.calls = []

    def fake_run(self, *args):
        self.calls.append(args)
        if args[:2] == ("hdiutil", "attach"):
            (args[-2] / self.app.name).mkdir()
        if args[:2] == ("codesign", "--verify") and "mounted" in args[-1].parts and self.reject_copy:
            raise subprocess.CalledProcessError(1, "codesign")

    def test_finder_geometry(self):
        default = dmg.finder_settings(self.app, None)
        self.assertEqual(default["window_rect"][1], (640, 280))
        self.assertEqual(default["icon_locations"][self.app.name], (152, 119))
        with patch.object(subprocess, "check_output", return_value="  pixelWidth: 800\n  pixelHeight: 448\n"):
            large = dmg.finder_settings(self.app, Path("Install.png"))
        self.assertEqual(large["window_rect"][1], (800, 448))
        self.assertEqual(large["icon_locations"], {self.app.name: (190, 190), "Applications": (610, 190)})
        self.assertEqual((large["icon_size"], large["text_size"]), (128, 16))

    def test_publish_after_verify(self):
        for self.reject_copy in (True, False):
            self.calls.clear()
            with self.subTest(fail=self.reject_copy), patch.object(cli, "SYSTEM", "macos"), \
                 patch.object(cli, "run", self.fake_run), patch.object(Path, "readlink", return_value=Path("/Applications")), \
                 patch.object(dmg, "layout", lambda app, image, bg: image.write_bytes(b"verified")), \
                 contextlib.redirect_stderr(io.StringIO()):
                status = cli.main(["dmg", str(self.app), "--sign", "Developer ID Application"])
                self.assertEqual(status, int(self.reject_copy))
                self.assertEqual(self.calls[-1][:2], ("hdiutil", "detach"))
                self.assertEqual(self.output.read_bytes(), b"original" if self.reject_copy else b"verified")
                signed, = [c for c in self.calls if c[:2] == ("codesign", "--sign")]
                self.assertEqual(signed[-1].suffix, ".dmg")
                self.assertIn("--timestamp", signed)

    def test_notarization_requires_stapled_input_before_build_or_upload(self):
        def missing_ticket(*args, **kwargs):
            self.calls.append(args)
            if args[:3] == ("xcrun", "stapler", "validate"):
                raise subprocess.CalledProcessError(1, args)

        with patch.object(cli, "SYSTEM", "macos"), patch.object(cli, "run", missing_ticket), \
             patch.object(dmg, "layout") as layout, contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(cli.main(["dmg", str(self.app), "--sign", "Developer ID",
                                       "--notarize", "profile"]), 1)
            layout.assert_not_called()
            self.assertEqual(self.calls[-1], ("xcrun", "stapler", "validate", self.app))
            self.assertFalse(any("notarytool" in args for args in self.calls))
            self.assertEqual(self.output.read_bytes(), b"original")

    def test_invalid_input_never_builds(self):
        for system, args in [
            ("windows", []), ("linux", []), ("macos", ["--sign", "-"]),
            ("macos", ["-o", str(self.app / "nested.dmg")]),
            ("macos", ["-o", str(self.output.with_suffix(".zip"))]),
            ("macos", ["--background", "missing.png"]),
            ("macos", ["--notarize", "profile"]),
            ("macos", ["--sign", "Developer", "--notarize", "profile", "--no-timestamp"]),
        ]:
            with self.subTest(system=system, args=args), patch.object(cli, "SYSTEM", system), \
                 patch.object(dmg, "layout") as layout, contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(cli.main(["dmg", str(self.app), *args]), 1)
                layout.assert_not_called()
                self.assertEqual(self.output.read_bytes(), b"original")


if __name__ == "__main__":
    unittest.main()
