"""Portable publishing tests. All writes use temporary directories or fake services."""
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
from urllib.parse import quote
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import publish_hosts as hosts
import publishing
import updates


class PublishingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.project = self.root / "app"
        self.project.mkdir()
        self.site = self.root / "hosting"
        self.manifest = self.project / "capillary.json"
        self.url = "https://example.org/notes"
        self.config = dict(id="dev.example.notes", name="My Notes", version="1.0.0", updates={"url": self.url})
        self.manifest.write_text(json.dumps(self.config))
        self.parser = argparse.ArgumentParser()
        commands = self.parser.add_subparsers(dest="command")
        publishing.arguments(commands.add_parser("release"))
        publishing.commands(commands)
        self.output = io.StringIO()
        for manager in (patch.object(Path, "home", return_value=self.root), contextlib.redirect_stdout(self.output),
                        patch.dict(os.environ, {}, clear=True)):
            manager.__enter__()
            self.addCleanup(manager.__exit__, None, None, None)
        self.profile = self.root / ".config/capillary/publish.json"
        self.profile.parent.mkdir(parents=True)
        self.profile.write_text(json.dumps(dict(provider="local", destination=str(self.site))))

    def release(self, platform="macos", channel="stable", version="1.0.0", delta=False):
        self.config["version"] = version
        self.manifest.write_text(json.dumps(self.config))
        report = dict(self.config, platform=platform, channel=channel)
        report.pop("updates", None)
        mac = platform == "macos"
        base = f"My Notes-{version}-" + ("macos-arm64" if mac else "windows-x64")
        content = {base + ".zip": b"archive"}
        if mac:
            report["submissions"] = {"app": "test", "dmg": "test"}
            content[base + ".dmg"] = b"image"
        else:
            report["thumbprint"] = "a" * 40
        if "updates" in self.config:
            directory = self.url + ("" if channel == "stable" else "/" + channel)
            feed = "dev.example.notes" + (".xml" if mac else ".appinstaller")
            report["feed"] = directory + "/" + feed
            if mac:
                xml = ('<rss xmlns:sparkle="urn:test"><channel><sparkle:bundleIdentifier>dev.example.notes'
                       f'</sparkle:bundleIdentifier><item><sparkle:version>{version}</sparkle:version>'
                       f'<enclosure url="{directory}/{quote(base)}.zip"/>')
                if delta:
                    name = base + "-from-0.9.0.delta"
                    content[name] = b"delta"
                    xml += f'<sparkle:deltas><enclosure url="{directory}/{quote(name)}"/></sparkle:deltas>'
                content[feed] = (xml + "</item></channel></rss>\r\n<!-- signature -->").encode()
            else:
                content[base + ".msix"] = b"msix"
                config = dict(self.config, updates=dict(url=directory))
                identity = updates.windows_identity(config, "CN=Test")
                content[feed] = ET.tostring(updates.windows_feed(config, identity, base + ".msix", feed).getroot())
        report["sha256"] = {name: hashlib.sha256(data).hexdigest() for name, data in content.items()}
        for name, data in content.items():
            (self.project / name).write_bytes(data)
        receipt = self.project / (base + ".json")
        receipt.write_text(json.dumps(report))
        return receipt

    def invoke(self, command, *options):
        args = self.parser.parse_args([command, str(self.project), *map(str, options)])
        args.publish_action(args)
        path = publishing.log_path(self.config, publishing.destination(args))
        events = publishing.records(path)
        if events:
            return publishing.record_id(events[-1])

    def test_opt_in_and_dry_run_without_network_or_credentials(self):
        args = self.parser.parse_args(["release"])
        self.assertFalse(args.publish or args.dry_run or args.stage)
        receipt = self.release()
        with patch.object(publishing, "connect", side_effect=AssertionError("network")):
            for provider, dest, extra in (("s3", "s3://bucket/path", ["--region", "eu-west-1"]),
                                          ("r2", "s3://bucket", ["--account-id", "a"*32]),
                                          ("custom", "https://files.example.org", []), ("local", self.site, [])):
                self.invoke("publish", "--dry-run", "--receipt", receipt, "--provider", provider,
                            "--destination", dest, *extra)
        self.assertFalse(self.site.exists())
        self.assertFalse((self.root / ".local").exists())
        self.assertIn("Dry run", self.output.getvalue())

    def test_cross_platform_all_downloads_before_feeds(self):
        mac = self.release(channel="beta", delta=True)
        win = self.release("windows", "beta")
        order = []
        write = hosts.Local.write

        def track(host, path, token):
            order.append(path.suffix)
            write(host, path, token)

        with patch.object(hosts.Local, "write", track):
            for _ in range(2):
                self.invoke("publish", "--channel", "beta", "--receipt", mac, "--receipt", win)
        self.assertEqual(order, [".zip", ".dmg", ".delta", ".zip", ".msix", ".xml", ".appinstaller"])
        self.assertEqual(len(list((self.site / "beta").iterdir())), 7)
        self.assertEqual(list(self.site.iterdir()), [self.site / "beta"])

    def test_archive_only_release(self):
        del self.config["updates"]
        receipt = self.release("windows")
        self.invoke("publish", "--receipt", receipt)
        self.assertEqual([file.suffix for file in self.site.iterdir()], [".zip"])
        with self.assertRaisesRegex(ValueError, "Staging"):
            self.invoke("publish", "--receipt", receipt, "--stage")

    def test_hashes_paths_channel_and_duplicate_platform_checked_before_upload(self):
        mac, win = self.release(), self.release("windows")
        with self.assertRaisesRegex(ValueError, "one receipt"):
            self.invoke("publish", "--receipt", mac, "--receipt", mac)
        with self.assertRaisesRegex(ValueError, "channel"):
            self.invoke("publish", "--receipt", mac, "--channel", "nightly")
        report = json.loads(win.read_text())
        report["sha256"]["../secret"] = "0" * 64
        win.write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "unexpected artifacts"):
            self.invoke("publish", "--receipt", mac, "--receipt", win)
        self.release("windows")
        win.with_suffix(".msix").write_bytes(b"corrupt")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.invoke("publish", "--receipt", mac, "--receipt", win)
        self.assertFalse(self.site.exists())

    def test_changed_url_rejected_even_with_matching_digest(self):
        receipt = self.release()
        feed = self.project / "dev.example.notes.xml"
        data = feed.read_bytes().replace(b"example.org", b"other.example")
        feed.write_bytes(data)
        report = json.loads(receipt.read_text())
        report["sha256"][feed.name] = hashlib.sha256(data).hexdigest()
        receipt.write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "Sparkle downloads"):
            self.invoke("publish", "--receipt", receipt)

    def test_unsigned_or_linked_input_is_never_uploaded(self):
        for platform, key in (("macos", "submissions"), ("windows", "thumbprint")):
            receipt = self.release(platform)
            report = json.loads(receipt.read_text())
            del report[key]
            receipt.write_text(json.dumps(report))
            with self.assertRaises(ValueError):
                self.invoke("publish", "--receipt", receipt)
        receipt = self.release()
        file = receipt.with_suffix(".zip")
        backup = file.rename(self.project / "other.zip")
        try:
            file.symlink_to(backup)
        except OSError:
            self.skipTest("Cannot create symlinks on this host.")
        with self.assertRaisesRegex(ValueError, "linked"):
            self.invoke("publish", "--receipt", receipt)
        self.assertFalse(self.site.exists())

    def test_publish_and_promote_cannot_silently_downgrade(self):
        staged = self.invoke("publish", "--receipt", self.release(), "--stage")
        newer = self.invoke("publish", "--receipt", self.release(version="2.0.0"))
        with self.assertRaisesRegex(ValueError, "newer version"):
            self.invoke("promote", staged)
        with self.assertRaisesRegex(ValueError, "newer version"):
            self.invoke("publish", "--receipt", self.release())
        with self.assertRaisesRegex(ValueError, "Select"):
            self.invoke("promote", newer)
        self.assertIn(b"2.0.0", (self.site / "dev.example.notes.xml").read_bytes())

    def test_stage_promote_rollback_and_diverged_live_feed(self):
        options = ["--channel", "nightly"]
        first = self.invoke("publish", "--receipt", self.release(channel="nightly"), *options)
        feed = self.site / "nightly/dev.example.notes.xml"
        original = feed.read_bytes()
        second = self.release(channel="nightly", version="1.1.0")
        staged = self.invoke("publish", "--receipt", second, "--stage", *options)
        self.assertEqual(feed.read_bytes(), original)
        (self.project / feed.name).unlink()
        self.invoke("history", *options)
        self.assertIn(staged, self.output.getvalue())
        with self.assertRaisesRegex(ValueError, "Select"):
            self.invoke("promote", staged, "--channel", "stable")
        self.invoke("promote", staged, *options)
        self.assertIn(b"1.1.0", feed.read_bytes())
        self.invoke("rollback", first, "--dry-run", *options)
        self.assertIn(b"1.1.0", feed.read_bytes())
        self.invoke("rollback", first, *options)
        self.assertEqual(feed.read_bytes(), original)
        self.assertTrue((feed.parent / second.with_suffix(".zip").name).exists())
        feed.write_bytes(b"external change")
        with self.assertRaisesRegex(ValueError, "Live feed"):
            self.invoke("promote", staged, *options)
        self.assertEqual(feed.read_bytes(), b"external change")

    def test_conflicts_and_missing_staged_download_leave_feeds_unchanged(self):
        self.invoke("publish", "--receipt", self.release())
        feed = self.site / "dev.example.notes.xml"
        original = feed.read_bytes()
        new = self.release(version="2.0.0")
        staged = self.invoke("publish", "--stage", "--receipt", new)
        package = self.site / new.with_suffix(".zip").name
        package.write_bytes(b"different")
        with self.assertRaisesRegex(ValueError, "conflicting"):
            self.invoke("publish", "--receipt", new)
        self.assertEqual(package.read_bytes(), b"different")
        package.unlink()
        with self.assertRaisesRegex(ValueError, "conflicting"):
            self.invoke("promote", staged)
        self.assertEqual(feed.read_bytes(), original)

    def test_retry_after_second_feed_failure(self):
        receipts = ["--receipt", self.release(), "--receipt", self.release("windows")]
        write = hosts.Local.write

        def fail(host, path, token):
            if path.suffix == ".appinstaller":
                raise OSError("interrupted")
            write(host, path, token)

        with patch.object(hosts.Local, "write", fail), self.assertRaises(OSError):
            self.invoke("publish", *receipts)
        self.assertTrue((self.site / "dev.example.notes.xml").exists())
        self.assertFalse((self.site / "dev.example.notes.appinstaller").exists())
        self.invoke("publish", *receipts)
        self.assertTrue((self.site / "dev.example.notes.appinstaller").exists())

    def test_no_secrets_or_hooks_in_profile_and_destinations(self):
        for url in ("http://example.org", "https://user:secret@example.org", "https://example.org/?token=x"):
            with self.assertRaises(ValueError):
                self.invoke("history", "--provider", "custom", "--destination", url)
        for name in ("token", "script", "postPublish"):
            self.profile.write_text(json.dumps({name: "private"}))
            with self.assertRaisesRegex(ValueError, "Expected only"):
                self.invoke("history")
        self.assertNotIn("private", self.output.getvalue())

    def test_custom_conditional_headers_and_redirect_rejection(self):
        os.environ["CAPILLARY_PUBLISH_TOKEN"] = "fake"
        host = hosts.Custom("https://example.org/path")
        with patch.object(hosts.http.client, "HTTPSConnection") as connection:
            client = connection.return_value
            response = client.getresponse.return_value.__enter__.return_value
            response.status = 302
            with self.assertRaisesRegex(ValueError, "302"):
                host.read("a.zip")
            self.assertEqual(client.request.call_count, 1)
            response.status = 200
            response.getheader.return_value = '"v1"'
            response.read.side_effect = [b"data", b""]
            response.length = 0
            self.assertEqual(host.read("a.zip"), (hashlib.sha256(b"data").hexdigest(), '"v1"'))
            file = self.release().with_suffix(".zip")
            host.write(file, '"v1"')
            method, url, _, headers = client.request.call_args.args
            self.assertEqual((method, url), ("PUT", "/path/My%20Notes-1.0.0-macos-arm64.zip"))
            self.assertEqual(headers["If-Match"], '"v1"')
            self.assertEqual(headers["Content-Type"], "application/zip")

    def test_bucket_conditional_write_and_download_digest(self):
        os.environ.update(AWS_ACCESS_KEY_ID="fake", AWS_SECRET_ACCESS_KEY="fake")
        boto = Mock()
        errors = Mock(BotoCoreError=RuntimeError, ClientError=ValueError)
        with patch.dict(sys.modules, {"boto3": boto, "botocore.config": Mock(), "botocore.exceptions": errors}):
            bucket = hosts.Bucket("s3://my-bucket/path", "auto", "a"*32)
        self.assertEqual(boto.client.call_args.kwargs["endpoint_url"], "https://" + "a"*32 + ".r2.cloudflarestorage.com")
        file = self.release().with_suffix(".zip")
        bucket.write(file, None)
        call = bucket.client.put_object.call_args.kwargs
        self.assertEqual(call["Key"], "path/" + file.name)
        self.assertEqual(call["IfNoneMatch"], "*")
        bucket.client.get_object.return_value = dict(Body=io.BytesIO(b"archive"), ETag='"etag"')
        self.assertEqual(bucket.read(file.name), (hashlib.sha256(b"archive").hexdigest(), '"etag"'))

    def test_github_feed_uploaded_before_rename_and_restored_on_error(self):
        os.environ["GITHUB_TOKEN"] = "fake"
        self.release()
        feed = self.project / "dev.example.notes.xml"
        new = dict(id=2, state="uploaded", digest="sha256:" + hashlib.sha256(feed.read_bytes()).hexdigest())
        old = dict(new, name=feed.name, id=1)
        calls = []

        def api(host, method, url, token, **kwargs):
            calls.append((method, url, kwargs.get("data")))
            if "/tags/" in url:
                return {"id": 7}
            if method == "GET":
                return [old]
            if method == "POST":
                return dict(new, name=url.split("?name=")[1])
            if method == "PATCH" and url.endswith("/2"):
                raise ValueError("rename failed")

        with patch.object(hosts, "request", side_effect=api):
            github = hosts.GitHub("owner/repo", "beta")
            with self.assertRaisesRegex(ValueError, "rename failed"):
                github.write(feed, 1)
        self.assertEqual([method for method, _, _ in calls], ["GET", "POST", "GET", "PATCH", "PATCH", "PATCH"])
        self.assertEqual(calls[-1], ("PATCH", "/repos/owner/repo/releases/assets/1", {"name": feed.name}))


if __name__ == "__main__":
    unittest.main()
