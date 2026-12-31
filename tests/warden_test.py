"""Policy regressions using only temporary projects and the SDK's offline catalog."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import plugin_install
import plugin_registry
import warden


def inventory(*permissions, commands=()):
    return dict(windows=[dict(id="main", commands=list(commands), permissions=list(permissions))])


def ids(report):
    return {f["id"] for f in report["findings"]}


class WardenTest(unittest.TestCase):
    def setUp(self):
        root = cli.ROOT / "build/security15/warden"
        root.mkdir(parents=True, exist_ok=True)
        folder = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(folder.cleanup)
        self.project = Path(folder.name).resolve()
        self.manifest = self.project / "capillary.json"
        self.configure()
        self.web = self.project / "web"
        self.web.mkdir()
        self.page = self.web / "index.html"
        self.page.write_text('<script defer src="main.js"></script>', encoding="utf-8")

    def configure(self, **fields):
        self.config = dict(name="Demo", id="org.example.demo", version="1.0.0", **fields)
        self.manifest.write_text(json.dumps(self.config), encoding="utf-8")

    def audit(self, **kwargs):
        return warden.audit(self.project, **kwargs)

    def install(self, *, modify=None):
        catalog = plugin_registry.catalog()
        entry = next(p for p in catalog["plugins"] if p["name"] == "@capillary/csv" and p["version"] == "1.0.0")
        self.configure(plugins={entry["name"]: entry["version"]})
        files = dict(entry["files"])
        if modify:
            modify(files)
        folder = self.project / "capillary_plugins/capillary/csv"
        for name, contents in files.items():
            path = folder / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(contents.encode("utf-8"))
        lock = dict(schema=1, roots=self.config["plugins"], plugins={entry["name"]: plugin_install._record(files)})
        (self.project / "capillary.lock").write_text(json.dumps(lock), encoding="utf-8")
        return catalog, entry, folder

    def test_no_implicit_inspection_execution_or_writes(self):
        self.configure(services={"secure": True, "fs": False, "process": []})
        with patch("subprocess.Popen", side_effect=AssertionError), patch("socket.socket", side_effect=AssertionError):
            report = self.audit()
            self.assertEqual(self.audit(), report)
        self.assertFalse((self.project / ".capillary").exists())
        self.assertFalse(report["coverage"]["windows"])
        self.assertEqual(report["windows"], [])
        self.assertEqual(report["services"], ["secure"])
        self.assertEqual(ids(report), {"W-INVENTORY"})
        self.assertEqual(report["changes"], dict(added=[], resolved=[]))
        self.assertEqual(ids(self.audit(spec=inventory("Secure"))), set())

    def test_window_evidence_and_least_privilege(self):
        self.configure(services={"secure": True, "sqlite": True, "process": ["helper"]})
        spec = inventory("Secure", "UserPresence", "HTTP", commands=["show", "read"])
        spec["windows"].append(dict(id="aux", commands=[], permissions=["UserPresence", "Secure"]))
        result = self.audit(spec=spec)
        self.assertTrue(result["coverage"]["windows"])
        self.assertEqual([w["id"] for w in result["windows"]], ["aux", "main"])
        self.assertEqual(result["windows"][1]["commands"], ["read", "show"])
        self.assertEqual(ids(result), {"W-HELPERS", "W-INACTIVE-GRANT", "W-UNUSED-SERVICE", "W-SHARED-GRANT"})
        self.assertEqual(len(result["findings"]), len({f["fingerprint"] for f in result["findings"]}))
        self.assertTrue(all(f["fix"] and f["path"] for f in result["findings"]))
        spec["windows"].reverse()
        self.assertEqual(self.audit(spec=spec), result)

    def test_invalid_inputs(self):
        for bad in ({}, [], {"windows": []}, {"windows": [{}]}, inventory("Unknown"), inventory("HTTP", "HTTP"),
                    inventory(commands=["cap.secure.get"]), inventory(commands=[[]])):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.audit(spec=bad)
        for bad in (dict(profile="invalid"), dict(baseline={}), dict(baseline=dict(self.audit(), appId="other.app")),
                    dict(baseline=self.audit(profile="production")), dict(baseline=self.audit(spec=inventory())),
                    dict(baseline=dict(self.audit(), findings=[dict(fingerprint="leak-this")]))):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.audit(**bad)
        for data in ('{"id":"old","id":"new"}', "a" * (warden.MIB + 1), '{"api_key": "do-not-echo"}'):
            self.manifest.write_text(data, encoding="utf-8")
            with self.assertRaises(ValueError) as err:
                self.audit()
            self.assertNotIn("do-not-echo", str(err.exception))

    def test_changes_and_stable_fingerprints(self):
        self.page.write_text("<script>go()</script>", encoding="utf-8")
        previous = self.audit(spec=inventory("Window"))
        self.assertEqual(ids(previous), {"W-CSP"})
        self.page.write_text("<p>Test</p>", encoding="utf-8")
        self.configure(services={"secure": True})
        spec = inventory("Window", "Secure", "UserPresence", commands=["read"])
        result = self.audit(spec=spec, baseline=previous)
        self.assertEqual(ids(result), {"W-NEW-PERMISSION", "W-NEW-COMMAND", "W-NEW-SERVICE"})
        self.assertEqual(result["changes"]["resolved"], [previous["findings"][0]["fingerprint"]])
        self.assertEqual(result["changes"]["added"], sorted(f["fingerprint"] for f in result["findings"]))
        self.assertEqual(sum(f["severity"] == "high" for f in result["findings"]), 2)
        self.assertEqual(self.audit(spec=spec, baseline=previous), result)
        self.assertNotIn("W-NEW-PERMISSION", ids(self.audit(spec=spec, baseline=self.audit())))

    def test_frontend_scope_csp_and_dev_assets(self):
        self.web.rename(self.project / "dist")
        self.configure(frontend="dist")
        page = self.project / "dist/index.html"
        (page.parent / ".env").write_text('password="not-packaged"', encoding="utf-8")
        page.write_text('<!--<script>ignored</script>--><script type="application/json">{}</script>'
                        '<script src="https://capillary.invalid/main.js"></script>'
                        '<script type="module" src="./js/main.js"></script>', encoding="utf-8")
        self.assertEqual(ids(self.audit(spec=inventory())), set())
        for bad in ('<style>p{margin:0}</style>', '<link href="https://cdn.example.org/x.css" rel="stylesheet">',
                    '<script src="//cdn.example.org/x.js"></script>', '<button onclick="go()">',
                    '<SCRIPT SRC="https&#58;//example.org/main.js">', '<script>go()</script>'):
            with self.subTest(page=bad):
                page.write_text(bad, encoding="utf-8")
                self.assertIn("W-CSP", ids(self.audit()))
        page.write_text('<script type="module" src="/@vite/client"></script>', encoding="utf-8")
        self.assertIn("W-DEV-CLIENT", ids(self.audit()))
        self.configure(renderer="native")
        self.assertEqual(ids(self.audit(spec=inventory())), set())

    def test_secret_hygiene_does_not_export_matches(self):
        token = "ghp_" + "S" * 36
        secret = "demo-fixture-12345"
        (self.web / (token + ".js")).write_text("const key = '" + token + "'", encoding="utf-8")
        (self.web / "config.json").write_text(json.dumps({"clientSecret": secret}), encoding="utf-8")
        (self.web / "bundle.p12").write_bytes(b"\x00")
        (self.web / "private.txt").write_text("-----BEGIN OPENSSH PRIVATE KEY-----", encoding="utf-8")
        result = self.audit(spec=inventory())
        self.assertEqual(len(result["findings"]), 4)
        self.assertEqual(ids(result), {"W-CREDENTIAL"})
        self.assertTrue(all(f["severity"] == "critical" for f in result["findings"]))
        self.assertNotIn(token, json.dumps(result))
        self.assertNotIn(secret, json.dumps(result))
        (self.web / "config.json").write_text('{"clientSecret":"changed-value"}', encoding="utf-8")
        self.assertEqual(result, self.audit(spec=inventory()))

    def test_missing_page_still_checks_static_assets(self):
        self.page.unlink()
        (self.web / "key.pfx").touch()
        self.assertEqual(ids(self.audit(spec=inventory())), {"W-CREDENTIAL", "W-FRONTEND"})

    def test_tree_distinguishes_single_files_from_hard_links(self):
        self.assertNotIn("W-FRONTEND", ids(self.audit()))
        os.link(self.page, self.project / "other.html")
        self.assertIn("W-FRONTEND", ids(self.audit()))

    def test_bounded_read_and_no_follow(self):
        with patch.object(warden, "MAX_ENTRIES", 0):
            self.assertIn("W-FRONTEND", ids(self.audit()))
        with patch.object(warden, "MAX_TREE_BYTES", 1):
            self.assertIn("W-FRONTEND", ids(self.audit()))
        if hasattr(os, "mkfifo"):
            os.mkfifo(self.web / "pipe")
            self.assertIn("W-FRONTEND", ids(self.audit()))
            (self.web / "pipe").unlink()
        self.page.unlink()
        self.assertIn("W-FRONTEND", ids(self.audit()))
        try:
            self.page.symlink_to(self.manifest)
        except OSError:
            self.skipTest("No symlink support for this account")
        self.assertIn("W-FRONTEND", ids(self.audit()))

    def test_locked_audit_with_advisory_and_retirement(self):
        catalog, entry, folder = self.install()
        with patch("subprocess.Popen", side_effect=AssertionError), patch("socket.socket", side_effect=AssertionError):
            result = self.audit(spec=inventory())
        self.assertEqual(ids(result), set())
        self.assertEqual(result["plugins"], [dict(name="@capillary/csv", version="1.0.0", permissions=[], verified=True)])
        entry["retired"] = "do-not-repeat"
        catalog["advisories"].append(dict(name=entry["name"], version=entry["version"], message="do-not-repeat"))
        with patch.object(plugin_registry, "catalog", return_value=catalog):
            result = self.audit(spec=inventory())
            self.assertEqual(ids(result), {"W-PLUGIN-ADVISORY", "W-PLUGIN-RETIRED"})
            self.assertNotIn("do-not-repeat", json.dumps(result))
        (folder / "renderer/index.js").write_text("throw Error('edited')", encoding="utf-8")
        result = self.audit()
        self.assertIn("W-PLUGIN-SOURCE", ids(result))
        self.assertFalse(result["plugins"][0]["verified"])
        (folder.parent / "untracked").mkdir()
        self.assertIn("W-PLUGIN-TREE", ids(self.audit()))

    def test_stale_lock_and_untrusted_renderer(self):
        self.configure(plugins={"@capillary/csv": "^1.0.0"})
        self.assertIn("W-LOCK", ids(self.audit()))
        self.configure()
        previous = self.audit()
        def modify(files):
            manifest = json.loads(files["plugin.json"])
            manifest["permissions"] = ["Process"]
            files["plugin.json"] = json.dumps(manifest)
            files["renderer/index.js"] = 'const apiKey="synthetic-secret"'
        self.install(modify=modify)
        result = self.audit(baseline=previous)
        self.assertTrue({"W-PLUGIN-HASH", "W-CREDENTIAL", "W-NEW-PLUGIN-PERMISSION"} <= ids(result))
        self.assertFalse(result["plugins"][0]["verified"])

    def test_production_checks_and_update_validation(self):
        self.configure(services={"http": ["localhost"]}, updates={"url": "https://localhost/update"})
        (self.web / "source.js.map").write_text("{}", encoding="utf-8")
        self.assertEqual(ids(self.audit(spec=inventory("HTTP"))), set())
        result = self.audit(spec=inventory("HTTP"), profile="production")
        self.assertTrue({"W-LOCAL-HTTP", "W-LOCAL-UPDATES", "W-SOURCE-MAP", "W-SIGNING"} <= ids(result))
        self.configure(updates={"url": "http://user:do-not-echo@example.org/update"})
        result = self.audit()
        self.assertIn("W-UPDATES-INVALID", ids(result))
        self.assertNotIn("do-not-echo", json.dumps(result))

    def test_stable_receipts_and_update_protocols(self):
        self.configure(updates={"url": "https://downloads.example.org/stable"})
        folder = self.project / ".capillary/distribution"
        folder.mkdir(parents=True)
        for target, extensions, feed, extra in (
            ("windows-x64", [".zip", ".msix"], "org.example.demo.appinstaller", dict(thumbprint="f" * 40)),
            ("macos-arm64", [".zip", ".dmg"], "org.example.demo.xml", dict(submissions=dict(app="a", dmg="b"))),
        ):
            name = "Demo-1.0.0-" + target
            hashes = {name + suffix: "a" * 64 for suffix in extensions}
            hashes[feed] = "b" * 64
            report = dict(id="org.example.demo", name="Demo", version="1.0.0", platform=target.split("-")[0],
                          channel="stable", sha256=hashes, feed=self.config["updates"]["url"] + "/" + feed, **extra)
            path = folder / (name + ".json")
            path.write_text(json.dumps(report), encoding="utf-8")
            result = self.audit(spec=inventory(), profile="production")
            self.assertEqual(ids(result), set() if target.startswith("windows") else {"W-SPARKLE-KEY"})
            report["feed"] = "https://other.example.org/update"
            path.write_text(json.dumps(report), encoding="utf-8")
            self.assertIn("W-RECEIPT", ids(self.audit(profile="production")))
            path.unlink()


if __name__ == "__main__":
    unittest.main()
