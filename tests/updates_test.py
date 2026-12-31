"""Update configuration, feed identity, release isolation and publication safety."""
import base64
import contextlib
import io
import json
from pathlib import Path
import plistlib
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import distribution
import signing
import sparkle
import updates


class UpdateTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name).resolve()
        self.manifest = self.project / "capillary.json"
        self.config = {"id": "dev.example.notes", "version": "1.2.3", "name": "My Notes"}
        self.manifest.write_text(json.dumps(self.config))
        self.url = "https://downloads.example.org/stable"
        self.key = base64.b64encode(b"x" * 32).decode("ascii")

    def test_configuration_requires_clean_https(self):
        for value in ("http://invalid", "https://name:password@example.org", "https://example.org/?token",
                      "https://example.org/#notes", "https://example.org/../a", "https://example.org:99999",
                      "https://example.org/a b", "file:///tmp/test", None):
            with self.subTest(value=value), self.assertRaises(ValueError):
                cli.validate(dict(self.config, updates={"url": value}))
        for extra in ({"macPublicKey": "not-a-key"}, {"privateKey": "invalid"}, {"cohorts": 1}, {"macPublicKey": 42}):
            with self.assertRaises(ValueError):
                updates.validate(dict(extra, url=self.url))

    def test_setup_preserves_key_across_platforms_and_rejects_replacement(self):
        def configure(platform, directory):
            with patch.object(cli, "SYSTEM", platform), contextlib.redirect_stderr(io.StringIO()):
                return cli.main(["updates", directory, str(self.project)])
        with patch.object(sparkle, "key", return_value=self.key) as get_key:
            self.assertEqual(configure("macos", self.url + "/"), 0)
            self.assertTrue(get_key.call_args.kwargs["create"])
            self.assertEqual(configure("windows", self.url), 0)
            self.assertEqual(cli.config_for(self.project)["updates"], {"macPublicKey": self.key, "url": self.url})
            original = self.manifest.read_bytes()
            get_key.return_value = "different"
            self.assertEqual(configure("macos", self.url + "/beta"), 1)
            self.assertFalse(get_key.call_args.kwargs["create"])
            self.assertEqual(self.manifest.read_bytes(), original)
            self.assertEqual(configure("linux", self.url), 1)

    def test_local_package_never_embeds_sparkle(self):
        config = dict(self.config, updates={"url": self.url, "macPublicKey": self.key})
        self.manifest.write_text(json.dumps(config))
        (self.project / "web").mkdir()
        (self.project / "web/index.html").touch()
        with patch.object(cli, "SYSTEM", "macos"), patch.object(cli, "verify_platform"), \
             patch.object(cli, "stage_sources"), patch.object(cli, "blood"), patch.object(cli, "compile_native"), \
             patch.object(cli, "run", return_value='{"windows":[]}'), patch.object(sparkle, "prepare") as prepare:
            app, _ = cli.build(self.project)
        prepare.assert_not_called()
        self.assertNotIn("SUFeedURL", plistlib.loads((app / "Contents/Info.plist").read_bytes()))
        self.assertFalse((app / "Contents/Frameworks").exists())

    def test_windows_identity_is_consistent_and_launch_does_not_block(self):
        config = dict(self.config, updates={"url": self.url})
        identity = updates.windows_identity(config, "CN=Apples & Pears")
        doc = updates.windows_manifest(config, identity)
        package = ET.fromstring(ET.tostring(doc.getroot()))
        feed = updates.windows_feed(config, identity, "My Notes-1.2.3.msix", "dev.example.notes.appinstaller")
        main = feed.find("MainPackage")
        self.assertEqual(main.get("Uri"), self.url + "/My%20Notes-1.2.3.msix")
        self.assertEqual(main.get("Version"), "1.2.3.0")
        for attr in identity:
            self.assertEqual(package.find("{*}Identity").get(attr), main.get(attr))
        self.assertEqual(feed.find("UpdateSettings/OnLaunch").get("UpdateBlocksActivation"), "false")
        self.assertIsNotNone(feed.find("UpdateSettings/AutomaticBackgroundTask"))
        self.assertIsNone(feed.find("UpdateSettings/ForceUpdateFromAnyVersion"))
        for change in ({"version": "1.65536.0"}, {"version": "1.02.3"}, {"id": "dev." + "x"*50}):
            with self.assertRaises(ValueError):
                updates.windows_identity(dict(config, **change), "CN=Test")

    def test_failed_feed_publish_restores_previous_version(self):
        config = dict(self.config, updates={"url": self.url})
        target = self.project / "out"
        target.mkdir()
        bundle = self.project / "My Notes"
        bundle.mkdir()
        for path in ("My Notes.exe", "Capillary.dll"):
            (bundle / path).touch()
        archive = self.project / "app.zip"
        package = self.project / "app.msix"
        feed = self.project / "dev.example.notes.appinstaller"
        for path in (archive, package, feed):
            path.write_bytes(b"new")
        for name in ("app.zip", "app.msix", "app.json"):
            (target / name).write_bytes(b"old")
        (target / feed.name).mkdir()
        with patch.object(updates, "windows_release", return_value=[package, feed]), self.assertRaises(ValueError):
            distribution.finish(Mock(), "windows", bundle, archive, target / "app.zip", None,
                                signing.Signing("A"*40), None, config)
        for name in ("app.zip", "app.msix", "app.json"):
            self.assertEqual((target / name).read_bytes(), b"old")


if __name__ == "__main__":
    unittest.main()
