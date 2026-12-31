"""Offline Advisor profiles, evidence scope and Warden references."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import advisor


class AdvisorTests(unittest.TestCase):
    def setUp(self):
        base = ROOT / "build/security15/advisor"
        base.mkdir(parents=True, exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir=base)
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name).resolve()
        self.manifest = self.project / "capillary.json"
        self.app = dict(name="Test", id="org.example.test", version="1.0.0")
        self.manifest.write_text(json.dumps(self.app))
        self.store = self.project / ".capillary"
        self.path = self.store / "advisor/app-org.example.test/desktop/AUTH-1.json"

    def record(self, **options):
        args = dict(profile="desktop", check_id="AUTH-1", status="verified", owner="Rae",
                    evidence="review/42", expires="9999-12-31")
        return advisor.record(self.project, **{**args, **options})

    def checks(self, **options):
        return {c["id"]: c for c in advisor.review(self.project, **options)["checks"]}

    def test_profiles_add_checks_without_running_or_writing_anything(self):
        self.manifest.write_text(json.dumps({**self.app, "frontend": "missing"}))
        previous = set()
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected command")), \
                patch("socket.socket", side_effect=AssertionError("unexpected network")):
            for profile in ("desktop", "connected", "sensitive"):
                report = advisor.review(self.project, profile=profile)
                checks = report["checks"]
                ids = {c["id"] for c in checks}
                self.assertTrue(previous < ids)
                self.assertEqual(len(ids), len(checks))
                self.assertEqual(report["coverage"], {"verified": 0, "total": len(ids)})
                self.assertEqual({c["status"] for c in checks}, {"unknown"})
                self.assertEqual({c["area"] for c in checks}, {
                    "Authentication", "Sessions", "Storage", "Bridge isolation",
                    "Network", "Logging and privacy", "Updates", "Distribution"})
                for check in checks:
                    self.assertTrue(check["guidance"] and check["title"])
                    self.assertRegex(check["top10"], r"^A(0[1-9]|10):2025$")
                    for ref in check["asvs"]:
                        self.assertRegex(ref, r"^v5\.0\.0-\d+\.\d+\.\d+$")
                previous = ids
        self.assertFalse(self.store.exists())

    def test_records_are_per_app_and_profile_and_survive_version_changes(self):
        self.record(owner="  Zoë ", evidence="ticket/42")
        self.record(check_id="SESSION-1", status="failed")
        self.record(check_id="NET-1", status="na", evidence="Offline build")
        checks = self.checks()
        self.assertEqual(checks["AUTH-1"]["owner"], "Zoë")
        self.assertEqual(checks["AUTH-1"]["evidence"], "ticket/42")
        self.assertEqual(checks["SESSION-1"]["status"], "failed")
        self.assertEqual(checks["NET-1"]["status"], "na")
        self.assertEqual(advisor.review(self.project)["coverage"], {"verified": 1, "total": len(checks)})
        self.assertEqual(self.checks(profile="connected")["AUTH-1"]["status"], "unknown")
        self.record(profile="connected", status="failed")
        self.manifest.write_text(json.dumps({**self.app, "id": "org.example.other"}))
        self.assertEqual(self.checks()["AUTH-1"]["status"], "unknown")
        self.record(owner="Sam")
        self.manifest.write_text(json.dumps({**self.app, "version": "1.1.0"}))
        self.assertEqual(self.checks()["AUTH-1"]["owner"], "Zoë")
        self.assertEqual(self.checks(profile="connected")["AUTH-1"]["status"], "failed")

    def test_expiry_is_inclusive_in_utc_and_preserves_original_disposition(self):
        with patch.object(advisor, "datetime") as clock:
            clock.now.return_value = datetime(2032, 2, 29, 23, 59, tzinfo=timezone.utc)
            self.record(expires="2032-02-29")
            self.assertEqual(self.checks()["AUTH-1"]["status"], "verified")
            clock.now.return_value = datetime(2032, 3, 1, tzinfo=timezone.utc)
            for status in ("verified", "failed", "na"):
                with self.subTest(status=status):
                    self.record(status=status, expires="2032-02-29")
                    check = self.checks()["AUTH-1"]
                    self.assertEqual((check["status"], check["recordedStatus"]), ("expired", status))
                    self.assertEqual(check["evidence"], "review/42")
                    self.assertEqual(advisor.review(self.project)["coverage"]["verified"], 0)
            self.record()
            self.assertEqual(self.checks()["AUTH-1"]["status"], "verified")

    def test_invalid_review_never_creates_state(self):
        for options in (dict(profile="../escape"), dict(check_id="../../escape"), dict(check_id="NET-3"),
                        dict(status="unknown"), dict(status="expired"), dict(owner=" "), dict(evidence=""),
                        dict(evidence="bad\nline"), dict(evidence="x" * 1025), dict(owner="\x1b[31m"),
                        dict(expires="2029-02-29"), dict(expires="20280229"), dict(expires=None)):
            with self.subTest(options=options), self.assertRaises(ValueError):
                self.record(**options)
        with self.assertRaises(ValueError):
            advisor.review(self.project, profile="unknown")
        self.assertFalse(self.store.exists())

    def test_rejects_obvious_credentials_without_echoing_them(self):
        value = "ghp_" + "x" * 36
        for field in ("owner", "evidence"):
            with self.assertRaises(ValueError) as failure:
                self.record(**{field: value})
            self.assertNotIn(value, str(failure.exception))
        self.assertFalse(self.store.exists())
        self.record()
        data = json.loads(self.path.read_text())
        self.path.write_text(json.dumps({**data, "evidence": "Bearer " + "x" * 32}))
        with self.assertRaisesRegex(ValueError, "credential"):
            self.checks()

    def test_bad_manifest_or_corrupt_record_cannot_be_overwritten(self):
        self.record()
        data = json.loads(self.path.read_text())
        for raw in ("[]", "{", '{"status":NaN}', '{"id":"a","id":"b"}', "x" * 17000,
                    json.dumps({**data, "appId": "org.example.other"}),
                    json.dumps({**data, "id": "SESSION-1"}), json.dumps({**data, "profile": "connected"}),
                    json.dumps({**data, "schema": True}), json.dumps({**data, "owner": None})):
            self.path.write_text(raw)
            for operation in (self.checks, self.record):
                with self.assertRaises(ValueError):
                    operation()
                self.assertEqual(self.path.read_text(), raw)
        for raw in ("{}", "null", '{"id":"../out","version":"0.1.0"}',
                    '{"id":"a.b","version":"1.0.0","id":"b.a"}'):
            self.manifest.write_text(raw)
            with self.assertRaises(ValueError):
                self.record()

    def test_failed_replacement_keeps_old_evidence_and_cleans_temporary_file(self):
        self.record()
        with patch.object(os, "replace", side_effect=OSError("failure")), self.assertRaises(ValueError):
            self.record(owner="Sam")
        self.assertEqual(self.checks()["AUTH-1"]["owner"], "Rae")
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])
        if os.name != "nt":
            self.assertEqual(self.path.stat().st_mode & 0o077, 0)

    @unittest.skipIf(os.name == "nt", "link creation privileges vary on Windows")
    def test_refuses_links_and_non_regular_files(self):
        target = self.project / "other"
        target.mkdir()
        self.store.symlink_to(target, target_is_directory=True)
        for operation in (self.record, self.checks):
            with self.assertRaises(ValueError):
                operation()
        self.assertEqual(list(target.iterdir()), [])
        self.store.unlink()
        self.record()
        saved = target / "original"
        self.path.rename(saved)
        for create in (lambda: self.path.symlink_to(saved), lambda: os.link(saved, self.path),
                       lambda: os.mkfifo(self.path)):
            create()
            for operation in (self.record, self.checks):
                with self.assertRaises(ValueError):
                    operation()
            self.path.unlink()
        self.assertEqual(json.loads(saved.read_text())["owner"], "Rae")
        self.manifest.unlink()
        self.manifest.symlink_to(saved)
        with self.assertRaises(ValueError):
            self.checks()

    def test_warden_only_links_references_and_never_changes_review_outcomes(self):
        self.record(check_id="BRIDGE-1")
        refs = [dict(id=rule, severity="high", fingerprint=f"{i:064x}", path="omitted-warden-text", detail="omitted-warden-text")
                for i, rule in enumerate(("W-NEW-PERMISSION", "W-PLUGIN-HASH", "W-LOCAL-UPDATES", "W-FUTURE"))]
        report = dict(schema=1, kind="warden", appId=self.app["id"], version="1.0.0", profile="production",
                      findings=refs)
        result = advisor.review(self.project, warden=report)
        checks = {c["id"]: c for c in result["checks"]}
        self.assertEqual(checks["BRIDGE-1"]["status"], "verified")
        self.assertEqual(checks["DIST-2"]["status"], "unknown")
        for i, key in enumerate(("BRIDGE-1", "DIST-2", "UPDATE-1")):
            self.assertEqual(checks[key]["warden"][0]["fingerprint"], refs[i]["fingerprint"])
        self.assertEqual(result["unlinkedWarden"][0]["id"], "W-FUTURE")
        self.assertNotIn("omitted-warden-text", str(result))
        self.assertEqual(self.checks()["BRIDGE-1"]["warden"], [])
        for change in (dict(appId="org.example.other"), dict(version="1.0.1"), dict(kind="advisor"),
                       dict(schema=True), dict(profile="unknown"), dict(findings=None), dict(findings=[None]),
                       dict(findings=[refs[0], refs[0]]), dict(findings=[{**refs[0], "fingerprint": "<script>"}])):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.checks(warden={**report, **change})


if __name__ == "__main__":
    unittest.main()
