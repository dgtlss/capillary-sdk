"""Exercise the public release commands without using a real signing profile."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import updates


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name).resolve()
        self.manifest = self.path / "capillary.json"
        config = {"id": "dev.example.notes", "name": "My Notes", "version": "1.2.3",
                  "updates": {"url": "https://example.org/notes/"}}
        self.manifest.write_text(json.dumps(config))
        home = patch.object(Path, "home", return_value=self.path)
        home.start()
        self.addCleanup(home.stop)

    def call(self, *args, expected=0):
        output = io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            code = cli.main([*args, str(self.path)])
        self.assertEqual(code, expected, output.getvalue())
        return output.getvalue()

    def test_bump_and_generate_notes_from_a_git_range(self):
        def git(*args):
            subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=t@example.org",
                            "-c", "commit.gpgsign=false", *args], cwd=self.path, check=True, stdout=subprocess.PIPE)
        git("init")
        git("add", "capillary.json")
        git("commit", "-m", "First release")
        for part, version in [("patch", "1.2.4"), ("minor", "1.3.0"), ("major", "2.0.0")]:
            self.assertEqual(self.call("version", part).strip(), version)
            self.assertEqual(cli.config_for(self.path)["version"], version)
        git("commit", "-am", "Add notebooks")
        self.assertEqual(self.call("notes", "--from", "HEAD~1").strip(), "# My Notes 2.0.0\n\n- Add notebooks")

    def test_channel_url_and_offline_preview(self):
        config = cli.config_for(self.path)
        self.assertEqual(updates.channel_url(config, "stable"), "https://example.org/notes")
        self.assertEqual(updates.channel_url(config, "beta"), "https://example.org/notes/beta")
        with patch.object(cli, "SYSTEM", "macos"), patch.object(cli, "build_local") as build, \
             patch.object(cli.publishing, "publish") as publish:
            self.assertIn("nightly", self.call("release", "--channel", "nightly", "--dry-run",
                                              "--publish", "--provider", "local", "--destination", "out"))
            self.call("release", "--stage", expected=1)
            self.call("release", "--rollout-hours", "-1", expected=1)
            build.assert_not_called()
            publish.assert_not_called()
        self.assertEqual(cli.config_for(self.path), config)

    def test_release_hands_approved_receipts_to_publisher(self):
        notes = self.path / "notes.md"
        notes.write_text("# Changes\n- A & B")
        receipt = self.path / "receipt.json"
        with patch.object(cli, "SYSTEM", "macos"), patch.object(cli, "build_local", return_value=receipt), \
             patch.object(cli.publishing, "publish") as publish:
            self.call("release", "--channel", "beta", "--notes", str(notes), "--rollout-hours", "4",
                      "--publish", "--stage", "--provider", "local", "--destination", "out")
            project, receipts, args = publish.call_args.args
            self.assertEqual((project, receipts), (self.path, [receipt]))
            self.assertEqual((args.notes_text, args.rollout_hours, args.channel), (notes.read_text(), 4, "beta"))
            self.assertTrue(args.stage)
            notes.write_bytes(b"test\0")
            self.call("release", "--notes", str(notes), expected=1)
            publish.assert_called_once()

    def test_reject_untrusted_desktop_settings(self):
        for extra in [{"desktop": {"schemes": ["file"]}}, {"services": {"process": ["../bad"]}},
                      {"services": {"http": ["*.example.org"]}}, {"services": {"sqlite": 1}}]:
            with self.assertRaises(ValueError):
                cli.validate(dict(cli.config_for(self.path), **extra))
        with self.assertRaises(ValueError):
            cli.features.check_declarations({"desktop": {"contextMenu": ["missing"]}}, {"menu": []})


if __name__ == "__main__":
    unittest.main()
