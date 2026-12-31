import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import guidance


class HelpTests(unittest.TestCase):
    def test_diagnostics(self):
        with tempfile.TemporaryDirectory() as folder:
            manifest = Path(folder) / "capillary.json"
            for data, hint in [('{"name":\n}', "capillary.json:2:1:"),
                               ('{"name":"Test","id":"org.test","version":"1.0.0","profiel":"size"}',
                                "Did you mean 'profile'?")]:
                manifest.write_text(data, encoding="utf-8")
                with contextlib.redirect_stderr(io.StringIO()) as err, contextlib.redirect_stdout(io.StringIO()) as out:
                    self.assertEqual(cli.main(["inspect", folder, "--json"]), 1)
                self.assertEqual(out.getvalue(), "")
                self.assertIn(hint, err.getvalue())
                self.assertIn("https://usecapillary.com/docs#guide-cli", err.getvalue())

    def test_native_dependency_failure(self):
        hint = guidance.guidance("smoke", "Install clang++, the C++ standard library and nlohmann-json3-dev.")
        self.assertIn("capillary doctor --native", hint)
        self.assertIn("#guide-plain", hint)

    def test_existing_guides(self):
        for guide, _ in guidance.GUIDES.values():
            self.assertTrue((cli.ROOT / "docs" / (guide + ".md")).is_file(), guide)


if __name__ == "__main__":
    unittest.main()
