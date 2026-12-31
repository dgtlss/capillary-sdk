"""Offline review checks with synthetic packages and recorded-shape GitHub responses."""
from contextlib import redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import plugin_official as runner
import plugin_registry as registry
import plugin_scan as scanner
import plugin_spec as spec


def release(name="demo", version="1.0.0", **fields):
    manifest = {
        "schema": 1, "name": "@capillary/" + name, "version": version, "title": "Demo",
        "description": "Demo", "category": "Data", "license": "MIT", "repository": registry.REPO,
        "sdk": "^1.2.0", "platforms": ["linux", "windows"], "permissions": [], "dependencies": {},
        "renderer": "renderer/index.js", **fields,
    }
    files = {"plugin.json": json.dumps(manifest), "README.md": "Résumé",
             "renderer/index.js": "export const answer = 42;",
             "tests/test.mjs": "throw new Error('Do not execute');"}
    return spec.entry(files)


def catalog(*items, advisories=()):
    return {"schema": 1, "plugins": list(items), "advisories": list(advisories)}


OFFICIAL = {"capillary": scanner.OFFICIAL}


class ScanTests(unittest.TestCase):
    def test_cli_is_offline_and_checks_current_checkout(self):
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected execution")), redirect_stdout(io.StringIO()) as out:
            status = scanner.main(["--json"])
        report = json.loads(out.getvalue())
        self.assertEqual(status, 0, report["errors"])
        self.assertFalse(report["github"])
        self.assertEqual(report["versions"], len(registry.catalog()["plugins"]))
        self.assertGreater(report["resolutions"], 0)

    def test_every_version_and_platform_uses_installer_constraints(self):
        old = release(dependencies={"@capillary/lib": "^1.0.0"})
        current = release(version="2.0.0")
        lib = release("lib", platforms=["linux"], dependencies={"@capillary/demo": "1.0.0"})
        errors = scanner.scan(catalog(old, current, lib), OFFICIAL)["errors"]
        self.assertTrue(any("@capillary/demo@1.0.0" in e and "cycle" in e and "linux" in e for e in errors))
        self.assertTrue(any("windows" in e and "@capillary/lib" in e for e in errors))
        self.assertFalse(any("@capillary/demo@2.0.0" in e for e in errors))
        lib = release("lib", sdk="^9.0.0")
        self.assertTrue(scanner.scan(catalog(old, lib), OFFICIAL)["errors"])

    def test_advisory_and_retirement_affect_transitive_resolution(self):
        app = release(dependencies={"@capillary/lib": "1.0.0"})
        lib = release("lib", dependencies={"@capillary/sub": "^1.0.0"})
        sub = release("sub")
        warning = dict(name=sub["name"], version=sub["version"], message="Upgrade.")
        data = catalog(app, lib, sub, advisories=[warning])
        report = scanner.scan(data, OFFICIAL)
        self.assertTrue(any("demo@1.0.0" in e and "sub@1.0.0" in e for e in report["errors"]))
        sub["retired"] = "No longer supported."
        self.assertTrue(scanner.scan(data, OFFICIAL)["errors"])
        data["plugins"].append(release("sub", "1.1.0"))
        report = scanner.scan(data, OFFICIAL)
        self.assertEqual(report["errors"], [])
        self.assertTrue(any("retired" in flag for flag in report["review"]))
        data["advisories"][0]["version"] = "8.0.0"
        self.assertTrue(scanner.scan(data, OFFICIAL)["errors"])

    def test_catalog_must_match_disk_and_retirements_must_exist(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(registry, "ROOT", Path(tmp)):
            root = Path(tmp)
            (root / "advisories.json").write_text("[]")
            (root / "retired.json").write_text('[{"name":"@capillary/missing","version":"1.0.0","message":"Gone"}]')
            (root / "catalog.json").write_bytes(registry.generate())
            with self.assertRaisesRegex(ValueError, "retirement"):
                scanner.reviewed_catalog()
            (root / "catalog.json").write_text("{}")
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                scanner.reviewed_catalog()

    def test_source_flags_include_tests_and_retired_sources_without_printing_secrets(self):
        item = release(permissions=["HTTP"])
        item["retired"] = "Deprecated"
        secret = "ghp_" + "x" * 36
        item["files"]["tests/test.mjs"] = "import 'node:child_process';\neval('');\n// " + secret
        item["files"]["renderer/index.js"] = "fetch('/');"
        with patch("subprocess.Popen", side_effect=AssertionError("ran source")):
            report = scanner.scan(catalog(item), OFFICIAL)
        self.assertNotIn(secret, str(report))
        self.assertIn("credential", str(report["errors"]))
        for flag in ("tests/test.mjs:2 dynamic code", "process execution", "permissions HTTP", "network access"):
            self.assertIn(flag, str(report["review"]))

    def test_official_scope_is_reserved_and_checked_once(self):
        data = catalog(release(), release("other"))
        repo = {"full_name": scanner.SDK, "private": False, "owner": dict(scanner.OFFICIAL, type="User")}
        with patch.object(scanner, "api", return_value=repo) as get:
            self.assertEqual(scanner.scan(data, OFFICIAL, True)["errors"], [])
            get.assert_called_once_with(scanner.SDK)
            repo["owner"]["id"] += 1
            self.assertTrue(scanner.scan(data, OFFICIAL, True)["errors"])
        with self.assertRaises(ValueError):
            scanner.scan(data, {"capillary": dict(scanner.OFFICIAL, login="other")})
        data["plugins"][0]["repository"] = "https://github.com/dgtlss/other"
        self.assertTrue(scanner.scan(data, OFFICIAL)["errors"])


class PublisherTests(unittest.TestCase):
    def setUp(self):
        self.item = release(repository="https://github.com/Alice/demo")
        manifest = dict(spec.validate(self.item["files"]), name="@alice/demo")
        self.item = spec.entry({**self.item["files"], "plugin.json": json.dumps(manifest)})
        self.commit = "a" * 40
        self.record = {"issue": 123, "commit": self.commit, "directory": "src/demo/"}
        self.publisher = {"login": "Alice", "id": 42, "releases": {scanner.ref(self.item): self.record}}
        self.publishers = dict(OFFICIAL, alice=self.publisher)
        account = {"type": "User", "login": "Alice", "id": 42}
        draft = parse_qs(urlsplit(registry.submit(self.item["files"])).query)
        self.issue = {"user": account, "html_url": registry.REPO + "/issues/123", "title": draft["title"][0],
                      "body": draft["body"][0] + "\n" + self.item["repository"] + "/commit/" + self.commit}
        self.repo = {"owner": account, "private": False, "full_name": "Alice/demo"}
        entries = []
        for path, source in self.item["files"].items():
            raw = source.encode()
            oid = hashlib.sha1(b"blob %d\0%s" % (len(raw), raw)).hexdigest()
            entries.append(dict(path="src/demo/" + path, type="blob", mode="100644", sha=oid))
        self.tree = dict(truncated=False, tree=entries)
        self.responses = {"Alice/demo": self.repo, f"{scanner.SDK}/issues/123": self.issue,
                          "Alice/demo/commits/" + self.commit: {"sha": self.commit},
                          f"Alice/demo/git/trees/{self.commit}?recursive=1": self.tree}

    def errors(self):
        with patch.object(scanner, "api", side_effect=self.responses.__getitem__):
            return scanner.scan(catalog(self.item), self.publishers, True)["errors"]

    def test_cli_issue_and_exact_commit_bytes(self):
        self.assertEqual(self.errors(), [])
        self.tree["tree"][0]["sha"] = "b" * 40
        self.assertIn("differs", str(self.errors()))

    def test_submission_must_bind_owner_release_and_source(self):
        for obj, field, value in (
                (self.repo, "owner", dict(self.repo["owner"], id=1234)),
                (self.repo, "private", True), (self.repo, "full_name", "Alice/renamed"),
                (self.issue, "user", dict(self.issue["user"], login="mallory")),
                (self.issue, "user", dict(self.issue["user"], id=7)),
                (self.issue, "pull_request", {}), (self.issue, "title", "[Plugin] @alice/demo@1.0.1"),
                (self.issue, "html_url", "https://github.com/Alice/demo/issues/123"),
                (self.issue, "body", self.issue["body"].replace(self.item["sha256"], "")),
                (self.issue, "body", self.issue["body"].replace(self.commit, "main")),
                (self.responses["Alice/demo/commits/" + self.commit], "sha", "b" * 40),
                (self.tree, "truncated", True), (self.tree["tree"][0], "mode", "120000")):
            with self.subTest(field=field, value=value), patch.dict(obj, {field: value}):
                self.assertTrue(self.errors())

    def test_invalid_evidence_rejected_before_gh(self):
        for obj, field, value in ((self.publisher, "login", "Mallory"), (self.publisher, "id", True),
                                  (self.record, "issue", "123"), (self.record, "commit", "main"),
                                  (self.record, "directory", "../"),
                                  (self.item, "repository", "https://github.com/Alice/../demo"),
                                  (self.item, "repository", "https://example.org/Alice/demo")):
            with self.subTest(field=field), patch.dict(obj, {field: value}), patch.object(scanner, "api") as get:
                self.assertTrue(scanner.scan(catalog(self.item), self.publishers, True)["errors"])
                get.assert_not_called()

    def test_gh_uses_read_only_api_and_fails_closed(self):
        with patch("subprocess.run") as run:
            run.return_value.returncode = 1
            with self.assertRaisesRegex(ValueError, "GitHub GET"):
                scanner.api(scanner.SDK)
            self.assertEqual(run.call_args.args[0], ["gh", "api", "--hostname", "github.com", "--method", "GET",
                                                    "repos/" + scanner.SDK])


class RunnerTests(unittest.TestCase):
    def test_community_requires_main_push_and_clean_environment(self):
        official = dict(release(), verified=True)
        community = dict(release("community"), verified=False, name="@alice/demo")
        data = catalog(official, community, dict(community, platforms=["macos"]), dict(community, retired="Gone"))
        env = dict(GITHUB_ACTIONS="true", GITHUB_REPOSITORY=scanner.SDK, GITHUB_REF="refs/heads/main",
                   GITHUB_EVENT_NAME="push", PRIVATE_CREDENTIAL="private", GITHUB_ENV="command file")
        def source(path):
            return (community if path.parents[1].name == "alice" else official)["files"]

        with patch.object(scanner, "reviewed_catalog", return_value=data), \
                patch.object(scanner, "check_catalog", return_value={"errors": []}), \
                patch.object(spec, "read", side_effect=source), \
                patch.object(runner.cli, "SYSTEM", "linux"), redirect_stdout(io.StringIO()):
            def run(args):
                self.assertNotIn("PRIVATE_CREDENTIAL", os.environ)
                self.assertNotIn("GITHUB_ENV", os.environ)
                calls.append(Path(args[-1]).parents[1].name)
                return 0

            for overrides, expected in (({}, ["capillary", "alice"]), ({"GITHUB_REF": "refs/heads/topic"}, []),
                                        ({"GITHUB_EVENT_NAME": "pull_request"}, []),
                                        ({"GITHUB_REPOSITORY": "fork/capillary-sdk"}, []), (None, ["capillary"])):
                calls = []
                event = {} if overrides is None else {**env, **overrides}
                with patch.dict(os.environ, event, clear=True), patch.object(runner.cli, "main", side_effect=run):
                    runner.main()
                self.assertEqual(calls, expected)
            with patch.dict(os.environ, dict(env, GH_TOKEN="dummy"), clear=True), self.assertRaises(SystemExit):
                runner.main()


if __name__ == "__main__":
    unittest.main()
