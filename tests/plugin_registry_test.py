"""Validate catalogs and trust policy without connecting to a registry."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import plugin_registry as registry
import plugin_spec as spec


class CatalogTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.files = spec.read(registry.ROOT / "community/capillary/csv/1.0.0")
        self.item = spec.entry(self.files)
        env = patch.dict(os.environ, CAPILLARY_PLUGIN_SIGNERS="")
        env.start()
        self.addCleanup(env.stop)

    def encode(self, *items):
        return registry._encode({"schema": 1, "plugins": list(items), "advisories": []})

    def test_checked_in_catalog_is_reproducible(self):
        self.assertEqual(registry.generate(), (registry.ROOT / "catalog.json").read_bytes())
        packages = registry.catalog()["plugins"]
        self.assertTrue(any(item["name"] == "@capillary/csv" and item["verified"] for item in packages))
        for item in packages:
            for name, constraint in item["dependencies"].items():
                self.assertTrue(any(p["name"] == name and spec.matches(p["version"], constraint)
                                    and set(item["platforms"]) <= set(p["platforms"]) for p in packages))

    def test_version_constraints(self):
        for specifier, yes, no in (("1.3.4", "1.3.4", "1.3.5"), ("^0.2.3", "0.2.9", "0.3.0"),
                                   ("^0.0.1", "0.0.1", "0.0.2"), ("^2.0.0", "2.8.1", "3.0.0"),
                                   ("~1.2.5", "1.2.8", "1.3.0")):
            self.assertTrue(spec.matches(yes, specifier))
            self.assertFalse(spec.matches(no, specifier))
        for bad in ("1.0", "*", "01.1.2", "^^1.2.3", "2.0.1-rc", 12):
            with self.assertRaises(ValueError):
                spec.requirement(bad)

    def test_untrusted_catalog_cannot_claim_publisher_or_change_source(self):
        raw = self.encode(dict(self.item, verified=True))
        url = "https://registry.example.org/catalog.json"
        with patch.object(registry, "_download", return_value=raw) as download:
            for invalid in (url, "http://registry.example.org/catalog.json"):
                with self.assertRaises(ValueError):
                    registry.catalog(invalid)
            download.assert_not_called()
            with self.assertRaisesRegex(ValueError, "mismatch"):
                registry.catalog(url, "a" * 64)
            item, = registry.catalog(url, hashlib.sha256(raw).hexdigest())["plugins"]
            self.assertFalse(item["verified"])
        for field, value in [("size", 0), ("permissions", ["HTTP"]), ("files", dict(self.files, **{"README.md": "edited"}))]:
            with self.assertRaises(ValueError):
                registry._decode(self.encode({**self.item, field: value}))
        with self.assertRaises(ValueError):
            registry._decode(self.encode(self.item, self.item))
        with self.assertRaises(ValueError):
            spec.parse('{"schema":1,"schema":1}')

    def test_portable_source_paths_and_schema(self):
        for path in ("../outside", "/tmp/foo", "renderer/../main.js", "src\\file.js", "src/con.js",
                     "src/helper.exe", "renderer/Index.js", "renderer/index.js/test.js", ".env"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                spec.validate({**self.files, path: "test"})
        for key, value in [("install", "bad"), ("schema", True), ("name", "@con/foo"),
                           ("repository", "https://u:p@example.org"), ("repository", "javascript:alert(1)"),
                           ("platforms", ["macos", "macos"]), ("native", {}), ("dependencies", {"@capillary/csv": "^1.0.0"})]:
            bad = json.loads(self.files["plugin.json"])
            bad[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                spec.manifest(bad)

    @unittest.skipIf(os.name == "nt", "Private credentials on Windows come from the environment")
    def test_secret_bound_to_exact_url_and_removable(self):
        url = "https://registry.example.org/private/catalog.json"
        with patch.object(Path, "home", return_value=self.path), patch.object(
                registry.getpass, "getpass", side_effect=["dummy", ""]):
            registry.login(url)
            path = registry._token_file(url)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            with patch.object(registry, "build_opener") as opener:
                registry._download(url + "/different")
                self.assertFalse(opener.return_value.open.call_args.args[0].has_header("Authorization"))
                registry._download(url)
                self.assertEqual(opener.return_value.open.call_args.args[0].get_header("Authorization"), "Bearer dummy")
            with self.assertRaises(ValueError):
                registry._NoRedirect().redirect_request(None)
            registry.login(url)
            self.assertFalse(path.exists())

    @unittest.skipUnless(shutil.which("ssh-keygen") and os.name != "nt", "Requires OpenSSH signing")
    def test_signer_policy_checks_identity_and_contents(self):
        key = self.path / "test"
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key], check=True)
        signed = registry.publish(self.path, self.files, key)
        signers = self.path / "signers"
        with patch.dict(os.environ, CAPILLARY_PLUGIN_SIGNERS=str(signers)):
            for identity in ("@other/project", self.item["name"]):
                signers.write_text(identity + " " + key.with_suffix(".pub").read_text())
                if identity == self.item["name"]:
                    self.assertTrue(registry.catalog(self.path)["plugins"][0]["verified"])
                else:
                    with self.assertRaisesRegex(ValueError, "Untrusted"):
                        registry.catalog(self.path)
            changed = spec.entry({**self.files, "README.md": "changed"})
            with self.assertRaisesRegex(ValueError, "signed"):
                registry._decode(self.encode(changed))
            with self.assertRaisesRegex(ValueError, "Untrusted"):
                registry._decode(self.encode(dict(changed, signature=signed["signature"])))


if __name__ == "__main__":
    unittest.main()
