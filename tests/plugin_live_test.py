"""Exercise signed metadata, retirement and approved downloads without network access."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import plugin_install
import plugin_live
import plugin_registry


class LiveTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.item = next(i for i in plugin_registry.catalog()["plugins"] if i["name"] == "@capillary/csv")
        self.metadata = {k: v for k, v in self.item.items() if k != "files"}
        self.catalog = dict(schema=1, plugins=[self.metadata], advisories=[])

    @unittest.skipUnless(shutil.which("ssh-keygen"), "OpenSSH required")
    def test_signed_metadata(self):
        key = self.root / "key"
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(key)], check=True)
        signers = self.root / "signers"
        signers.write_text(plugin_live.IDENTITY + " " + key.with_suffix(".pub").read_text())
        signed = plugin_live.sign(self.catalog, {"capillary": {"login": "test", "id": 1}}, "b"*40, key)
        row = plugin_live.decode(signed, signers)["plugins"][0]
        self.assertTrue(row["verified"])
        self.assertNotIn("files", row)
        with self.assertRaisesRegex(ValueError, "Untrusted"):
            plugin_live.decode(signed.replace(b"csv", b"new"), signers)
        with patch("time.time", return_value=9999999999), self.assertRaisesRegex(ValueError, "expired"):
            plugin_live.decode(signed, signers)

    def test_public_requests_identify_the_sdk_without_private_tokens(self):
        url = plugin_live.BASE + "index.json"
        with patch.dict("os.environ", CAPILLARY_PLUGIN_REGISTRY=url, CAPILLARY_PLUGIN_TOKEN="private"), \
                patch.object(plugin_registry, "build_opener") as opener:
            plugin_registry._download(url, public=True)
        request = opener.return_value.open.call_args.args[0]
        self.assertEqual(request.get_header("User-agent"), f"Capillary/{cli.VERSION} (+https://usecapillary.com)")
        self.assertFalse(request.has_header("Authorization"))

    def test_retired_entries_are_excluded_from_resolution(self):
        name = self.item["name"]
        roots = {name: self.item["version"]}
        old = plugin_install._resolve(roots, {}, self.catalog, set())
        self.metadata["retired"] = "Upgrade required"
        with self.assertRaisesRegex(ValueError, "Cannot resolve"):
            plugin_install._resolve(roots, old, self.catalog, set(old))
        with self.assertRaisesRegex(ValueError, "Retired plugin"):
            plugin_install._review(old, old, set(), self.catalog)

    def test_sources_only_download_after_review_and_must_match(self):
        app = self.root / "demo"
        self.assertEqual(cli.main(["new", str(app)]), 0)
        cmd = ["add", self.item["name"], str(app), "--registry", "live"]
        with patch.object(plugin_live, "catalog", return_value=self.catalog), patch.object(plugin_registry, "_download") as get:
            self.assertEqual(cli.main(cmd + ["--dry-run"]), 0)
            get.assert_not_called()
            get.return_value = json.dumps({**self.item["files"], "README.md": "altered"}).encode()
            self.assertEqual(cli.main(cmd + ["--trust"]), 1)
            self.assertFalse((app / "capillary.lock").exists())
            get.return_value = json.dumps(self.item["files"]).encode()
            self.assertEqual(cli.main(cmd + ["--trust"]), 0)
            get.assert_called_with(plugin_live.BASE + "sources/" + self.item["sha256"], public=True)
            self.assertEqual(cli.main(["audit", str(app), "--registry", "live", "--strict"]), 0)
            self.metadata["retired"] = "Upgrade"
            self.assertEqual(cli.main(["audit", str(app), "--registry", "live"]), 1)


if __name__ == "__main__":
    unittest.main()
