"""Offline release coordination tests with simulated GitHub and native signing."""
import argparse
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import distribution
import multibuild as multi


COMMIT = "a" * 40
APP = {"name": "My App", "id": "dev.test.app", "version": "1.2.3"}


def release_files(dest, target, channel="stable", *, app=APP):
    dest.mkdir(exist_ok=True)
    mac = target == "macos"
    base = "My App-1.2.3-" + ("macos-arm64" if mac else "windows-x64")
    report = dict(APP, platform=target, channel=channel, sourceCommit=COMMIT)
    with zipfile.ZipFile(dest / (base + ".zip"), "w") as package:
        info = "My App" + (".app/Contents/Resources/app.json" if mac else "/resources/app.json")
        package.writestr(info, json.dumps(dict(app, platform=target)))
    if mac:
        report["submissions"] = {"app": "app-id", "dmg": "dmg-id"}
        (dest / (base + ".dmg")).write_bytes(b"image")
    else:
        report["thumbprint"] = "A" * 40
    report["sha256"] = {p.name: distribution.digest(p) for p in dest.iterdir()}
    receipt = dest / (base + ".json")
    receipt.write_text(json.dumps(report))
    return receipt


class MultibuildTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.project = self.root / "sample app"
        self.project.mkdir()
        self.dest = self.project / ".capillary/distribution"
        (self.project / "capillary.json").write_text(json.dumps(APP))
        (self.project / "notes.md").write_text("What's new")
        (self.project / "ignored").write_text("excluded")
        self.stdout = io.StringIO()
        self.patch(contextlib.redirect_stdout(self.stdout))
        self.patch(patch.object(multi, "git", self.git))
        self.patch(patch.object(multi.time, "sleep"))
        self.http = self.patch(patch.object(multi, "api", side_effect=self.api))
        self.parser = argparse.ArgumentParser()
        distribution.arguments(self.parser)
        multi.arguments(self.parser)
        self.parser.set_defaults(channel="stable", notes=None, rollout_hours=None, delta_from=None)
        self.args = self.parser.parse_args(["--platform", "all", str(self.project)])
        multi.install(self.args)
        self.run_update, self.artifact_update = {}, {}
        self.commit = COMMIT
        self.status = ""
        self.dispatches = []
        self.waiting = True

    def patch(self, manager):
        result = manager.__enter__()
        self.addCleanup(manager.__exit__, None, None, None)
        return result

    def git(self, root, command, *args):
        if command == "rev-parse":
            return str(self.root) if args[0] == "--show-toplevel" else COMMIT
        if command == "remote":
            return "git@github.com:owner/repo.git"
        if command == "status":
            return self.status
        self.assertEqual(command, "archive")
        self.assertEqual(args[-1], COMMIT + ":sample app")
        with zipfile.ZipFile(args[1].split("=", 1)[1], "w") as source:
            for name in ("capillary.json", "notes.md"):
                source.write(self.project / name, name)

    def api(self, repo, path="", *, body=None, output=None, timeout=None):
        self.assertEqual(repo, "owner/repo")
        if not path:
            return {"default_branch": "main"}
        if path == "/branches/main":
            return {"commit": {"sha": self.commit}}
        if path == "/actions/workflows/capillary-release.yml/dispatches":
            self.assertTrue(body["return_run_details"])
            self.assertEqual(body["ref"], "main")
            self.assertEqual(body["inputs"]["commit"], COMMIT)
            self.dispatches.append(body["inputs"])
            return {"workflow_run_id": len(self.dispatches)}
        run_id = len(self.dispatches)
        target = self.dispatches[-1]["target"]
        run_path = f"/actions/runs/{run_id}"
        if path == run_path:
            status = "waiting" if self.waiting else "completed"
            self.waiting = False
            run = dict(id=run_id, head_sha=COMMIT, head_branch="main", path=multi.WORKFLOW,
                       display_title=f"Capillary {target} {COMMIT}", event="workflow_dispatch",
                       run_attempt=1, status=status, conclusion="success")
            return {**run, **self.run_update}
        if path == run_path + "/artifacts":
            with tempfile.TemporaryDirectory() as folder:
                files = Path(folder)
                release_files(files, target, self.args.channel)
                multi.record_source(files, COMMIT, run_id)
                self.blob = io.BytesIO()
                with zipfile.ZipFile(self.blob, "w") as package:
                    for p in files.iterdir():
                        package.write(p, p.name)
            digest = hashlib.sha256(self.blob.getvalue()).hexdigest()
            artifact = dict(id=run_id + 99, name=f"capillary-{run_id}-{target}", expired=False,
                            digest="sha256:" + digest)
            return {"artifacts": [{"name": "another-build"}, {**artifact, **self.artifact_update}]}
        self.assertEqual(path, f"/actions/artifacts/{run_id + 99}/zip")
        output.write(self.blob.getvalue())

    def mac(self, project, args):
        self.assertNotEqual(project, self.project)
        self.assertFalse((project / "ignored").exists())
        if args.notes:
            self.assertEqual(args.notes, project / "notes.md")
            self.assertEqual(args.notes.read_text(), "What's new")
        return release_files(args.output_dir, "macos", args.channel)

    def test_setup_binds_one_project_and_never_replaces_an_existing_workflow(self):
        workflow = (self.root / multi.WORKFLOW).read_text()
        self.assertIn("CAPILLARY_PROJECT: 'sample app'", workflow)
        self.assertIn("github.sha == inputs.commit", workflow)
        self.assertIn("environment: capillary-signing", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertNotIn("secrets.", workflow)
        self.assertNotIn("pull_request", workflow)
        with self.assertRaises(FileExistsError):
            multi.install(self.args)

    def test_host_and_dry_run_are_offline(self):
        local = Mock(return_value=Path("receipt.json"))
        self.assertEqual(multi.release(self.project, self.parser.parse_args([]), "macos", local), [Path("receipt.json")])
        self.args.dry_run = True
        self.assertEqual(multi.release(self.project, self.args, "macos", local), [])
        self.assertIn("windows: owner/repo", self.stdout.getvalue())
        self.assertFalse(self.dest.exists())
        self.assertEqual(local.call_count, 1)
        self.http.assert_not_called()

    def test_mac_and_windows_staged_together_with_only_public_inputs(self):
        self.args.channel = "beta"
        self.args.notes = self.project / "notes.md"
        self.args.rollout_hours = 12
        self.args.sign = "local identity"
        self.args.notarize = "private profile"
        self.args.publish = True
        receipts = multi.release(self.project, self.args, "macos", self.mac)
        self.assertEqual(len(receipts), 2)
        self.assertTrue(all(r.parent == self.dest / "beta" for r in receipts))
        self.assertEqual([json.loads(p.read_text())["platform"] for p in receipts], ["macos", "windows"])
        self.assertEqual(json.loads(self.dispatches[0]["options"]), dict(
            project="sample app", sdk=cli.VERSION, channel="beta", notes=["notes.md"]))
        multi.time.sleep.assert_called_once()
        self.assertIsNone(self.args.output_dir)

    def test_linux_uses_two_separate_workflow_runs(self):
        self.args.output_dir = self.root / "custom"
        receipts = multi.release(self.project, self.args, "linux", None)
        self.assertEqual([item["target"] for item in self.dispatches], ["macos", "windows"])
        self.assertTrue(all(r.is_file() and r.parent == self.args.output_dir for r in receipts))

    def test_remote_only_and_remote_credentials_rejected(self):
        self.args.platform = "windows"
        self.args.sign = "B" * 40
        with self.assertRaisesRegex(ValueError, "local only"):
            multi.release(self.project, self.args, "macos", None)
        self.http.assert_not_called()
        self.args.sign = None
        receipts = multi.release(self.project, self.args, "macos", None)
        self.assertEqual(len(receipts), 1)
        self.assertEqual(receipts[0].name, "My App-1.2.3-windows-x64.json")

    def test_dirty_source_and_branch_drift_fail_before_signing(self):
        self.status = " M capillary.json"
        with self.assertRaisesRegex(ValueError, "Commit project"):
            multi.release(self.project, self.args, "macos", None)
        self.http.assert_not_called()
        self.status, self.commit = "", "c" * 40
        with self.assertRaisesRegex(ValueError, "exact release commit"):
            multi.release(self.project, self.args, "macos", None)
        self.assertFalse(self.dispatches)

    def test_wrong_run_failed_job_or_stale_artifact_preserves_previous_outputs(self):
        self.dest.mkdir(parents=True)
        old = self.dest / "My App-1.2.3-macos-arm64.zip"
        old.write_bytes(b"previous")
        for run, artifact in (({"head_sha": "b"*40}, {}), ({"id": 9}, {}), ({"run_attempt": 2}, {}),
                              ({"conclusion": "failure"}, {}), ({}, {"name": "other"}),
                              ({}, {"expired": True}), ({}, {"digest": "sha256:bad"})):
            with self.subTest(run=run, artifact=artifact):
                self.run_update, self.artifact_update = run, artifact
                with self.assertRaises(ValueError):
                    multi.release(self.project, self.args, "macos", self.mac)
                self.assertEqual(old.read_bytes(), b"previous")
                self.assertEqual(list(self.dest.iterdir()), [old])

    def test_partial_installation_is_rolled_back_across_targets(self):
        self.dest.mkdir(parents=True)
        old = self.dest / "My App-1.2.3-macos-arm64.zip"
        old.write_bytes(b"previous")
        conflict = self.dest / "My App-1.2.3-windows-x64.json"
        conflict.mkdir()
        with self.assertRaisesRegex(ValueError, "non-file"):
            multi.release(self.project, self.args, "macos", self.mac)
        self.assertEqual(old.read_bytes(), b"previous")
        self.assertEqual(set(self.dest.iterdir()), {old, conflict})

    def test_timeout_and_ambiguous_dispatch_do_not_guess_a_run(self):
        self.args.platform = "windows"
        with patch.object(multi.time, "monotonic", side_effect=[0, 5500]):
            with self.assertRaisesRegex(ValueError, "Timed out"):
                multi.release(self.project, self.args, "macos", None)
        self.http.side_effect = [{"default_branch": "main"}, {"commit": {"sha": COMMIT}}, {}]
        with self.assertRaisesRegex(ValueError, "run ID"):
            multi.release(self.project, self.args, "macos", None)

    def test_receipt_and_payload_identity_are_both_checked(self):
        for key, value in (("id", "dev.other"), ("channel", "nightly"), ("version", "3.2.1"),
                           ("sourceCommit", "b"*40), ("workflowRun", 999),
                           ("platform", "macos"), ("thumbprint", ""), ("sha256", {"../other": "0"*64})):
            with self.subTest(field=key), tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp)
                receipt = release_files(folder, "windows")
                report = json.loads(receipt.read_text())
                report[key] = value
                receipt.write_text(json.dumps(report))
                with self.assertRaises(ValueError):
                    multi.verify(folder, "windows", APP, "stable", None, COMMIT, None)
        folder = self.root / "wrong"
        receipt = release_files(folder, "macos", app=dict(APP, id="dev.wrong"))
        with self.assertRaisesRegex(ValueError, "app identity"):
            multi.verify(folder, "macos", APP, "stable", None, COMMIT, None)
        receipt.with_suffix(".dmg").write_bytes(b"tampered")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            multi.verify(folder, "macos", APP, "stable", None, COMMIT, None)

    def test_archive_rejects_traversal_links_and_device_names(self):
        for index, name in enumerate(("../outside", "nested/app", "C:stream", "NUL.txt", "link")):
            with self.subTest(entry=name):
                archive = self.root / "artifact.zip"
                with zipfile.ZipFile(archive, "w") as package:
                    entry = zipfile.ZipInfo(name)
                    if name == "link":
                        entry.external_attr = 0o120777 << 16
                    package.writestr(entry, "payload")
                with self.assertRaises(ValueError):
                    multi.unpack(archive, self.root / str(index), flat=True)
        self.assertFalse((self.root / "outside").exists())

    def test_worker_rejects_drift_and_passes_only_allowed_host_flags(self):
        env = dict(GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_RUN_ID="8", GITHUB_SHA=COMMIT,
                   RUNNER_TEMP=str(self.root), CAPILLARY_PROJECT="sample app", CAPILLARY_TARGET="windows",
                   CAPILLARY_OPTIONS=json.dumps(dict(project="sample app", sdk=cli.VERSION, channel="beta",
                                                   notes=["notes.md"], sign="not-allowed", publish=True)))
        def native(argv):
            release_files(Path(argv[argv.index("--output-dir") + 1]), "windows", "beta")
            return 0

        with patch.dict(os.environ, env), patch.object(cli, "SYSTEM", "windows"), patch.object(cli, "main", side_effect=native) as run:
            with patch.dict(os.environ, GITHUB_SHA="b"*40):
                with self.assertRaisesRegex(ValueError, "matching"):
                    multi.worker(None)
            multi.worker(None)
            argv, = run.call_args.args
            self.assertEqual(argv[2:4], ["--platform", "host"])
            self.assertIn("--notes", argv)
            self.assertNotIn("--publish", argv)
            self.assertNotIn("--sign", argv)
            receipt, = (self.root / "capillary-8").glob("*.json")
            self.assertEqual(json.loads(receipt.read_text())["workflowRun"], 8)


if __name__ == "__main__":
    unittest.main()
