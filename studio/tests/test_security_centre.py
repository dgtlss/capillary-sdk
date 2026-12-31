"""Exercise Studio's security boundary with disposable projects and inspect JSON fixtures."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import launch
import advisor
import security


class SecurityCentreTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.session = Path(directory.name).resolve()
        self.root = self.session / "Counter"
        shutil.copytree(launch.ROOT / "templates/basic", self.root, ignore=shutil.ignore_patterns(".capillary"))
        self.studio = launch.Studio(self.session, self.root)
        self.studio.write()
        self.state = self.studio.state

    def scan(self, profile="desktop"):
        self.studio.dispatch("security", profile, 0, revision=self.state["revision"])
        return self.state["reports"]["security"]

    def inspect(self, permissions):
        fixture = dict(windows=[dict(id="main", permissions=permissions, commands=["read"],
                                     controls=[dict(value="PRIVATE")])])
        with patch("launch.dialog", return_value="yes") as ask, patch("launch.subprocess.Popen") as spawn:
            self.studio.dispatch("security-inspect", "sensitive", 0, revision=self.state["revision"])
            self.assertIn("trust", ask.call_args.args[0])
            self.assertIn(str(self.root), ask.call_args.args[0])
            self.assertEqual(spawn.call_args.args[0], launch.CLI + ["inspect", str(self.root), "--json"])
            path = self.session / "windows.json"
            path.write_text(json.dumps(fixture))
            self.studio.job = Mock(returncode=0)
            self.studio.tick()
            self.assertFalse(path.exists())
        self.assertFalse(self.state["failed"], self.state["notice"])
        self.assertNotIn("windows", self.state)
        self.assertNotIn("PRIVATE", (self.session / "state.json").read_text())
        return self.state["reports"]["security"]

    def test_static_scan_and_deltas_do_not_invoke_code_or_reuse_other_inventory(self):
        inspected = self.inspect([])
        self.assertIsNone(inspected["changes"])
        self.assertEqual(inspected["profile"], "sensitive")
        with patch("launch.subprocess.Popen") as spawn, patch("launch.dialog") as ask:
            first = self.scan()
            self.assertFalse(first["windows"])
            self.assertIsNone(first["changes"])
            page = self.root / "web/extra.html"
            page.write_text('<button onclick="PRIVATE()">Run</button>')
            second = self.scan()
            self.assertFalse(second["passed"])
            self.assertEqual(second["changes"]["added"], 1)
            self.assertEqual([f["id"] for f in second["findings"] if f["added"]], ["W-CSP"])
            self.assertNotIn("PRIVATE", json.dumps(second))
            page.unlink()
            self.studio.dispatch("refresh", "", 0)
            self.assertNotIn("security", self.state["reports"])
            third = self.scan()
            self.assertEqual([f["id"] for f in third["changes"]["resolved"]], ["W-CSP"])
            spawn.assert_not_called()
            ask.assert_not_called()
        second = self.inspect(["UserPresence"])
        self.assertEqual(second["windows"][0]["permissions"], ["UserPresence"])
        self.assertTrue(any(f["id"] == "W-NEW-PERMISSION" and f["added"] for f in second["findings"]))
        self.studio.dispatch("select", "", 1)
        self.assertNotIn("security", self.state["reports"])
        self.assertFalse(self.studio.security_baselines)

    def test_cancel_and_stale_or_untrusted_inputs(self):
        with patch("launch.dialog", return_value=None) as ask, patch("launch.subprocess.Popen") as spawn:
            for kind in ("security", "security-inspect"):
                for profile, index, revision in (("desktop", 1, 1), ("sensitive", 0, 0), ("desktop", 0, 2),
                                                  ("--inspect", 0, 1), ("../", 0, 1), ("desktop", 0, True)):
                    with self.assertRaises(ValueError):
                        self.studio.dispatch(kind, profile, index, revision=revision)
            ask.assert_not_called()
            self.studio.dispatch("security-inspect", "desktop", 0, revision=1)
            self.assertEqual(self.state["notice"], "Cancelled.")
            self.assertNotIn("security", self.state["reports"])
            config = dict(self.state["project"]["config"], version="1.1.0")
            (self.root / "capillary.json").write_text(json.dumps(config))
            ask.return_value = "yes"
            with self.assertRaisesRegex(ValueError, "changed"):
                self.studio.dispatch("security-inspect", "desktop", 0, revision=1)
            with self.assertRaisesRegex(ValueError, "changed"):
                self.scan()
            spawn.assert_not_called()

    def test_review_coverage_references_and_redaction(self):
        advisor.record(self.root, profile="connected", check_id="AUTH-1", status="verified",
                       owner="PRIVATE OWNER", evidence="PRIVATE NOTES", expires="2099-01-01")
        report = self.scan("connected")
        self.assertEqual(report["verified"], 1)
        self.assertNotIn("PRIVATE", json.dumps(report))
        self.assertTrue(any(c["top10"] and c["asvs"] for c in report["checks"]))
        self.assertTrue(any(c["warden"] for c in report["checks"]))
        self.assertEqual(self.scan()["verified"], 0)

    def test_invalid_or_oversized_reports_cannot_replace_baseline_or_disclose_errors(self):
        self.scan()
        before = self.studio.security_baselines[False]
        data = security.snapshot(self.root)
        data["advisor"]["checks"][0]["guidance"] = "PRIVATE" * 40000
        with patch("security.snapshot", side_effect=[data, ValueError("PRIVATE")]):
            for i in (1, 2):
                action = dict(kind="security", value="desktop", project=0, revision=self.state["revision"])
                (self.session / "request.json").write_text(json.dumps(dict(action=action, sequence=i)))
                self.studio.tick()
                self.assertTrue(self.state["failed"])
                self.assertNotIn("security", self.state["reports"])
                self.assertNotIn("PRIVATE", (self.session / "state.json").read_text())
                self.assertIs(before, self.studio.security_baselines[False])
