"""Deploy a simulated three-run build to a disposable loopback Capillary Server."""
import argparse
import contextlib
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.parse import quote
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tools"), str(ROOT / "server")]
import cli
import deploy
import deploy_linux
import distribution
import multibuild
import publish_hosts
from test_server import APP, OriginCase


class Deploy(OriginCase):
    cloud = True

    def setUp(self):
        super().setUp()
        self.project = self.root.resolve() / "app"
        self.project.mkdir()
        self.ring = self.root / "trusted.gpg"
        self.ring.touch()
        self.url = f"https://{self.host}/releases/ink"
        self.directory = "/releases/ink/beta/"
        self.output = io.StringIO()
        self.errors = io.StringIO()
        self.calls = []
        self.version(1)
        for manager in (patch.dict(os.environ, CAPILLARY_PUBLISH_TOKEN=self.publish, CAPILLARY_ADMIN_TOKEN=self.admin),
                        patch.object(http.client, "HTTPSConnection", http.client.HTTPConnection),
                        patch.object(multibuild, "git", self.git),
                        patch.object(multibuild, "snapshot", return_value=self.project),
                        patch.object(multibuild, "remote", self.remote),
                        patch.object(multibuild, "api", self.api),
                        patch.object(deploy.shutil, "which", return_value="gpgv"),
                        patch.object(deploy_linux, "verify_signature"),
                        contextlib.redirect_stdout(self.output), contextlib.redirect_stderr(self.errors)):
            manager.__enter__()
            self.addCleanup(manager.__exit__, None, None, None)
        self.command("--install-workflow")

    def version(self, n):
        self.commit = str(n) * 40
        self.config = dict(name="My Ink", id=APP, version=f"1.0.{n}",
                           updates=dict(url=self.url, macPublicKey="A" * 43 + "="))
        (self.project / "capillary.json").write_text(json.dumps(self.config))

    def command(self, *options, expected=0):
        self.output.seek(0)
        self.output.truncate()
        code = cli.main(["deploy", str(self.project), "--channel", "beta", *options])
        self.assertEqual(code, expected, self.errors.getvalue())
        return self.output.getvalue()

    def apply(self, *options, **kwargs):
        return self.command("--apply", "--url", self.url, "--keyring", str(self.ring), *options, **kwargs)

    def git(self, root, command, *args):
        if command == "rev-parse":
            return str(self.root.resolve()) if args[0] == "--show-toplevel" else self.commit
        if command == "show":
            return (self.root / deploy.WORKFLOW).read_text().rstrip()
        if command == "remote":
            return "git@github.com:owner/ink.git"
        self.assertEqual(command, "status")
        return ""

    def api(self, repo, path=""):
        return {"commit": {"sha": self.commit}} if path else {"default_branch": "main"}

    def remote(self, repo, branch, commit, target, options, folder, timeout, workflow):
        self.assertEqual(workflow, deploy.WORKFLOW)
        self.assertEqual(options, dict(project="app", sdk=cli.VERSION, channel="beta"))
        self.assertEqual((repo, branch, commit), ("owner/ink", "main", self.commit))
        self.calls.append(target)
        run = len(self.calls)
        out = folder / target
        out.mkdir()
        version = self.config["version"]
        url = self.url + "/beta/"
        info = dict(name="My Ink", id=APP, version=version, platform=target)
        report = dict(info, channel="beta", sourceCommit=commit, workflowRun=run)
        if target == "linux":
            name = "linux"
            package = deploy_linux.package_name(self.config)
            (out / package).write_bytes(b"deb")
            fields = (f"Package: {APP}\nVersion: {version}\nArchitecture: amd64\nFilename: {package}\n"
                      f"Size: 3\nSHA256: {distribution.digest(out / package)}\n\n").encode()
            (out / (hashlib.sha256(fields).hexdigest() + ".packages")).write_bytes(fields)
            feed = "InRelease"
            body = "signed " + version
        else:
            mac = target == "macos"
            name = f"My Ink-{version}-" + ("macos-arm64" if mac else "windows-x64")
            with zipfile.ZipFile(out / (name + ".zip"), "w") as package:
                path = "My Ink" + (".app/Contents/Resources/app.json" if mac else "/resources/app.json")
                package.writestr(path, json.dumps(info))
            if mac:
                report["submissions"] = dict(app="app-id", dmg="dmg-id")
                (out / (name + ".dmg")).write_bytes(b"disk")
                feed = APP + ".xml"
                body = (f"<rss><channel><bundleIdentifier>{APP}</bundleIdentifier><item><version>{version}</version>"
                        f'<enclosure url="{url}{quote(name)}.zip"/></item></channel></rss>\r\n')
            else:
                report["thumbprint"] = "A" * 40
                (out / (name + ".msix")).write_bytes(b"msix")
                feed = APP + ".appinstaller"
                body = (f'<AppInstaller Uri="{url}{feed}"><MainPackage Uri="{url}{quote(name)}.msix" '
                        f'Name="{APP}" Version="{version}.0"/></AppInstaller>')
        (out / feed).write_bytes(body.encode())
        report.update(feed=url + feed, sha256={f.name: distribution.digest(f) for f in out.iterdir()})
        (out / (name + ".json")).write_text(json.dumps(report))
        return run

    def test_linux_worker_binds_installer_index_signature_and_receipt(self):
        env = dict(GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_SHA=self.commit, GITHUB_RUN_ID="77",
                   CAPILLARY_PROJECT="app", CAPILLARY_TARGET="linux", RUNNER_TEMP=str(self.root),
                   CAPILLARY_OPTIONS=json.dumps(dict(project="app", channel="beta", sdk=cli.VERSION)),
                   CAPILLARY_APT_FINGERPRINT="F" * 40, CAPILLARY_DEB_MAINTAINER="Ink <ink@example.org>")
        out = self.root / "capillary-77"
        package = out / deploy_linux.package_name(self.config)

        def installer(argv):
            self.assertEqual(argv[:4], ["installer", str(self.project), "--format", "deb"])
            self.assertEqual(argv[-1], env["CAPILLARY_DEB_MAINTAINER"])
            package.write_bytes(b"DEB")
            return 0

        def commands(tool, *args, **kwargs):
            if tool == "dpkg-deb":
                self.assertEqual(args, ("--field", package))
                return f"Package: {APP}\nVersion: 1.0.1\nArchitecture: amd64\n"
            self.assertEqual(tool, "gpg")
            self.assertIn(env["CAPILLARY_APT_FINGERPRINT"], args)
            if "--clearsign" in args:
                (out / "InRelease").write_bytes(args[-1].read_bytes())
            else:
                self.assertIn("--export", args)

        with patch.dict(os.environ, env), patch.object(cli, "SYSTEM", "linux"), \
                patch.object(deploy_linux.platform, "machine", return_value="x86_64"), \
                patch.object(cli, "main", installer), patch.object(cli, "run", commands):
            deploy.run(argparse.Namespace(worker=True, dry_run=False))
        receipt, files, feed = deploy_linux.verify(out, self.config, "beta", self.commit, 77, self.ring)
        self.assertEqual(json.loads(receipt.read_bytes())["sourceCommit"], self.commit)
        self.assertIn(distribution.digest(files[1]), feed.read_text())
        deploy_linux.verify_signature.assert_called_with(feed, files[1], self.ring)
        package.write_bytes(b"wrong")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            deploy_linux.verify(out, self.config, "beta", self.commit, 77, self.ring)

    def test_offline_and_destination_guards(self):
        template = (self.root / deploy.WORKFLOW).read_text()
        for value in ("options: [macos, windows, linux]", "environment: capillary-signing",
                      "persist-credentials: false", "github.sha == inputs.commit", "CAPILLARY_PROJECT: 'app'"):
            self.assertIn(value, template)
        self.assertNotIn("secrets.", template)
        self.command("--install-workflow", expected=1)
        with patch.object(publish_hosts, "request", side_effect=AssertionError("network")):
            self.assertIn("Offline plan", self.command())
            self.command("--health", "--dry-run")
            self.command("--apply", expected=1)
            self.command("--apply", "--url", "https://other.invalid/releases/ink", expected=1)
            self.command("--apply", "--url", "http://example.org/releases/ink", expected=1)
            self.apply("--rollout", "110", expected=1)
            self.apply("--rollout", "10", "--threshold", "1", expected=1)
            (self.root / deploy.WORKFLOW).write_text("untrusted")
            self.apply(expected=1)
        self.assertEqual(self.calls, [])

    def test_publish_promote_health_and_rollback(self):
        self.assertIn("first live baseline", self.apply())
        self.assertEqual(self.calls, list(deploy.TARGETS))
        self.assertEqual(len(self.overview()["builds"]), 3)
        base = self.directory
        old = self.request("GET", base + "Packages")[2]
        self.assertIn(b"Version: 1.0.1", old)
        self.assertEqual(self.request("GET", base + "./Packages")[2], old)
        self.assertEqual(self.request("GET", base + "./InRelease")[2], b"signed 1.0.1")
        self.assertEqual(self.request("GET", base + "InRelease")[2], b"signed 1.0.1")
        self.version(2)
        self.assertIn("candidate at 0%", self.apply())
        self.assertEqual(self.request("GET", base + "Packages")[2], old)
        self.apply("--rollout", "20", "--threshold", "3")
        cohort = {"X-Capillary-Cohort": "19"}
        self.assertEqual(self.request("GET", base + "InRelease", **cohort)[2], b"signed 1.0.2")
        new = self.request("GET", base + "Packages", **cohort)[2]
        self.assertIn(b"Version: 1.0.2", new)
        self.assertEqual(self.request("GET", base + "Packages")[2], old)
        self.apply("--rollout", "100")
        self.assertEqual(self.request("GET", base + "Packages")[2], new)
        self.assertEqual(self.request("GET", base + "by-hash/SHA256/" + hashlib.sha256(old).hexdigest())[2], old)
        event = dict(date="2026-09-01", cause="SIGSEGV", version="1.0.2")
        self.post("crashes", dict(appId=APP, platform="linux", crashes=[event, dict(event, version="1.0.1")]))
        self.post("adoption", dict(appId=APP, version="1.0.2", platform="windows", channel="beta"))
        result = json.loads(self.apply("--health"))
        self.assertEqual(result["crashes"], [dict(platform="linux", cause="SIGSEGV", reports=1)])
        self.assertEqual(result["adoption"], [dict(platform="windows", reports=1)])
        self.assertEqual(len(result["feeds"]), 3)
        self.assertEqual(self.request("POST", "/v1/admin/deploy/health", {}, self.publish)[0], 401)
        self.apply("--rollback")
        self.assertEqual(self.request("GET", base + "Packages")[2], old)
        self.assertTrue(all(row["status"] == "rolledBack" for row in self.overview()["rollouts"]))
        self.apply(expected=1)  # Version must increase even after rollback.
        self.assertEqual(len(self.calls), 6)
        self.version(3)
        self.apply()

    def test_failed_upload_can_resume_and_stale_rollout_is_atomic(self):
        with patch.object(publish_hosts.Custom, "write", side_effect=OSError("offline")):
            self.apply(expected=1)
        self.assertEqual(self.overview()["files"], [])
        self.apply("--resume")
        self.assertEqual(len(self.calls), 3)
        self.version(2)
        self.apply()
        result = json.loads(self.apply("--health"))
        data = {k: result[k] for k in ("appId", "channel", "directory", "version", "expected")}
        data["expected"]["linux"] = "old"
        self.post("admin/deploy/rollout", dict(data, action="set", percent=50, threshold=0), 409, True)
        self.assertTrue(all(row["percent"] == 0 for row in self.overview()["rollouts"]))

    def test_independent_monitor_and_coordinated_recovery(self):
        self.apply()
        self.version(2)
        self.apply()
        self.apply("--rollout", "100", "--threshold", "3")
        feed = json.loads(self.apply("--health"))["feeds"]["linux"]
        for sequence in (1, 2, 3):
            probe = {k: feed[k] for k in ("path", "sha256", "revision")}
            probe.update(sequence=sequence, healthy=False)
            self.assertEqual(self.request("POST", "/v1/health", probe, self.health)[0], 200)
        self.assertEqual(self.request("GET", self.directory + "InRelease")[2], b"signed 1.0.1")
        self.assertEqual(self.request("POST", "/v1/health", probe, self.health)[0], 409)
        self.apply("--rollback")
        self.assertTrue(all(row["version"] == "1.0.1" for row in json.loads(self.apply("--health"))["feeds"].values()))

    def test_invalid_last_artifact_or_hash_prevents_partial_release(self):
        with patch.object(deploy_linux, "verify_signature", side_effect=ValueError("invalid signature")):
            self.apply(expected=1)
        self.assertEqual(self.overview()["files"], [])
        original = deploy.publish

        def corrupt(host, data, files):
            builds = data["builds"]["linux"]
            builds["sha256"][deploy_linux.package_name(self.config)] = "0" * 64
            return original(host, data, files)

        with patch.object(deploy, "publish", corrupt):
            self.apply(expected=1)
        state = self.overview()
        self.assertEqual(state["builds"], [])
        self.assertEqual(state["rollouts"], [])
        self.assertEqual(self.request("GET", self.directory + APP + ".xml")[0], 404)
        self.assertNotIn(self.publish, self.output.getvalue() + self.errors.getvalue())


if __name__ == "__main__":
    unittest.main()
