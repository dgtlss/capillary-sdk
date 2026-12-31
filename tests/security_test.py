"""Exercise the public offline security commands together, using an isolated SDK."""
from datetime import date, timedelta
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class SecurityCLI(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.app = self.root / "App"
        shutil.copytree(ROOT / "templates/basic", self.app, ignore=shutil.ignore_patterns(".capillary"))
        (self.app / "src/main.blood").write_text("deliberately invalid Blood")
        (self.app / "cli.py").write_text("raise RuntimeError('app imported')")

    def command(self, *args, success=True):
        process = subprocess.run([sys.executable, "-I", ROOT / "capillary", *args], cwd=self.app,
                                 capture_output=True, encoding="utf-8", errors="replace", timeout=30)
        self.assertEqual(process.returncode == 0, success, process.stdout + process.stderr)
        self.assertNotIn("Traceback", process.stderr)
        return process.stdout

    def test_static_scan_and_comparison(self):
        report = json.loads(self.command("warden", "audit", "--json"))
        self.assertFalse(report["coverage"]["windows"])
        self.assertFalse((self.app / ".capillary").exists())
        inventory = self.root / "windows.json"
        baseline = self.root / "base.json"
        window = dict(id="main", commands=[], permissions=[])
        inventory.write_text(json.dumps(dict(windows=[window])))
        self.command("warden", "audit", "--inventory", inventory, "--json", "--output", baseline)
        if os.name != "nt":
            self.assertEqual(baseline.stat().st_mode & 0o077, 0)
        window["permissions"].append("UserPresence")
        inventory.write_text(json.dumps(dict(windows=[window])))
        args = ("warden", "audit", "--inventory", inventory, "--baseline", baseline, "--json")
        diff = json.loads(self.command(*args, success=False))
        self.assertFalse(diff["passed"])
        finding = next(row for row in diff["findings"] if row["id"] == "W-NEW-PERMISSION")
        self.assertIn(finding["fingerprint"], diff["changes"]["added"])
        self.assertTrue(json.loads(self.command(*args, "--fail-on", "critical"))["passed"])
        inventory.write_text('{"windows": [], "windows": []}')
        self.command(*args, success=False)

    def test_advisor_gate_and_escaped_report(self):
        path = self.root / "policy.json"
        self.command("warden", "audit", "--json", "--output", path)
        self.command("owasp", "audit", "--require-complete", success=False)
        self.command("owasp", "review", "AUTH-1", "--status", "failed", "--owner", "Team <A>",
                     "--evidence", "QA-123 & <draft>", "--expires", str(date.today() + timedelta(days=30)))
        html = self.command("owasp", "report", "--warden", path, success=False)
        self.assertIn("QA-123 &amp; &lt;draft&gt;", html)
        self.assertNotIn("Team <A>", html)
        self.assertIn("script-src 'sha256-", html)
        self.assertIn("Policy failed", html)
        data = json.loads(self.command("owasp", "audit", "--json", "--warden", path, success=False))
        self.assertEqual(next(c for c in data["checks"] if c["id"] == "AUTH-1")["status"], "failed")
        self.assertFalse(data["passed"])
        path.write_text(json.dumps(dict(json.loads(path.read_text()), version="2.0.0")))
        self.assertFalse(self.command("owasp", "audit", "--warden", path, "--json", success=False))

    def test_reports_hide_literal_and_refuse_links(self):
        marker = "dummy-service-value"
        (self.app / "web/main.js").write_text(f'const client_secret = "{marker}"')
        html = self.command("warden", "report", "--profile", "production", success=False)
        self.assertNotIn(marker, html)
        self.assertIn("Policy failed", html)
        if os.name != "nt":
            link = self.root / "link"
            link.symlink_to(self.app / "web/main.js")
            self.command("warden", "report", "--output", link, success=False)
            self.assertIn(marker, link.read_text())

    def test_workflow_is_separate_and_does_not_overwrite(self):
        path = self.root / "workflow.yml"
        self.command("warden", "workflow", "--output", path)
        workflow = path.read_text()
        self.assertIn("ref: v" + (ROOT / "VERSION").read_text().strip(), workflow)
        self.assertIn("python3 -I sdk/capillary warden audit app", workflow)
        self.assertNotIn("--inspect", workflow)
        path.write_text("custom")
        self.command("warden", "workflow", "--output", path, success=False)
        self.assertEqual(path.read_text(), "custom")

    def test_sbom_sources_and_lock_validation(self):
        path = self.app / "package-lock.json"
        package = dict(version="1.2.0", resolved="https://private.invalid/app")
        path.write_text(json.dumps(dict(lockfileVersion=3, packages={
            "node_modules/@org/pkg": dict(package, dev=True),
            "node_modules/sub/node_modules/@org/pkg": package,
            "node_modules/tool": dict(package, dev=True)})))
        text = self.command("sbom")
        self.assertNotIn("private.invalid", text)
        bom = json.loads(text)
        self.assertEqual((bom["bomFormat"], bom["specVersion"]), ("CycloneDX", "1.6"))
        self.assertEqual(len(bom["components"]), 3)
        components = {c["name"]: c for c in bom["components"]}
        self.assertEqual(components["@org/pkg"]["scope"], "required")
        self.assertEqual(components["tool"]["scope"], "excluded")
        self.assertEqual(components["@org/pkg"]["purl"], "pkg:npm/%40org/pkg@1.2.0")
        path.write_text("{}")
        self.command("sbom", success=False)
        path.unlink()
        (self.app / "capillary.lock").write_text("{}")
        self.command("sbom", success=False)


if __name__ == "__main__":
    unittest.main()
