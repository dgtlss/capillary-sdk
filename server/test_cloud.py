"""Cloud management, metrics and real coordinator requests on disposable loopback origins."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import datetime as dt
import hashlib
import http.client
import json
import os
from pathlib import Path
from unittest.mock import patch

import main
import meter
import register_build
import store
from test_server import APP, FILE, OriginCase, publish_hosts


class Cloud(OriginCase):
    cloud = True

    def upload(self, path, body, match=None, status=None):
        file = Path(path)
        fields = {"Content-Type": publish_hosts.TYPES[file.suffix], "Cache-Control": publish_hosts.cache(file)}
        fields.update({"If-Match": match} if match else {"If-None-Match": "*"})
        code, headers, _ = self.request("PUT", path, body, self.publish, **fields)
        self.assertEqual(code, status or (204 if match else 201))
        return headers.get("ETag")

    def usage(self):
        summary = self.overview()["usage"]
        self.assertTrue(summary["previewOnly"])
        self.assertEqual(summary["currency"], "USD")
        return {item["metric"]: item["used"] for item in summary["items"]}

    def test_automatic_staging_with_explicit_telemetry_and_immutable_downloads(self):
        self.restart(False)  # Cloud alone, independent of --crashes or --rollouts.
        self.post("crashes", {}, 404)
        self.assertIsNone(self.overview()["diagnostics"])
        original = self.upload(FILE, b"package")
        self.upload(FILE, b"replacement", original, 409)
        path = "/releases/ink/" + APP + ".xml"
        etag = self.upload(path, b"stable")
        row, = self.overview()["rollouts"]
        self.assertEqual(row["status"], "ready")
        self.post("admin/rollout", dict(action="remove", path=path, revision=row["revision"],
                                        sha256=row["sha256"]), 409, True)
        self.upload(path, b"candidate", etag)
        self.restart(False)
        row, = self.overview()["rollouts"]
        self.assertEqual((row["status"], row["percent"]), ("active", 0))
        cohort = {"X-Capillary-Cohort": "0"}
        self.assertEqual(self.request("GET", path, **cohort)[2], b"stable")
        self.post("admin/rollout", dict(action="set", path=path, revision=row["revision"],
                                        sha256=row["sha256"], percent=1, threshold=0), admin=True)
        self.assertEqual(self.request("GET", path, **cohort)[2], b"candidate")
        self.assertEqual(self.request("GET", path)[2], b"stable")

    def test_existing_feeds_enrolled_on_upgrade_and_frozen_on_downgrade(self):
        self.cloud = False
        self.restart(False)
        self.assertIsNone(self.overview()["usage"])
        self.assertIsNone(self.overview()["builds"])
        self.assertEqual(self.request("POST", "/v1/builds", {}, self.publish)[0], 404)
        path = "/releases/ink/app.appinstaller"
        tag = self.upload(path, b"base")
        self.cloud = True
        self.restart(False)
        new = self.upload(path, b"next", tag)
        self.cloud = False
        self.restart(False)
        self.assertEqual(self.request("GET", path)[2], b"base")
        self.upload(path, b"another", new, 409)

    def test_transfer_exclusions_crash_validation_and_grouping(self):
        tag = self.upload(FILE, b"package")
        self.request("GET", FILE, token=self.publish)
        self.request("GET", FILE, **{"If-None-Match": tag})
        self.request("HEAD", FILE)
        self.request("GET", FILE, Range="bytes=2-3")
        self.request("GET", FILE)
        event = dict(cause="SIGSEGV", date="2026-01-01", version="1.0.0")
        data = dict(appId=APP, platform="macos", crashes=[event, dict(event, date="2026-01-02")])
        self.post("crashes", dict(data, crashes=[event, dict(event, stack="secret")]), 400)
        self.post("crashes", data)
        self.restart()
        self.assertEqual(self.usage(), dict(bytes=9, requests=2, crashes=2, builds=0))
        row, = self.overview()["diagnostics"]
        self.assertEqual((row["recent"], row["previous"], row["reports"]), (2, 0, 2))
        with closing(store.connect(self.root)) as db, db:
            db.execute("UPDATE crashes SET received=date('now','-7 days') WHERE day='2026-01-01'")
        row, = self.overview()["diagnostics"]
        self.assertEqual((row["recent"], row["previous"], row["reports"]), (1, 1, 2))

    def test_configurable_rates_rounding_and_utc_month_reset(self):
        path = self.root / "rates.json"
        rates = meter.load()
        rates["requests"] = {"included": 10, "cents": 100}
        path.write_text(json.dumps(rates))
        self.assertEqual(meter.load(path), rates)
        with self.assertRaises(ValueError):
            main.Server(self.root, 0, self.admin, self.publish, pricing=path)
        with closing(store.connect(self.root)) as db, db:
            first = dt.datetime(2026, 7, 1, tzinfo=dt.timezone.utc)
            with patch.object(store, "now", return_value=first):
                store.count_transfer(db, FILE, 11 * 2**30, cloud=True)
                meter.record(db, "2026-07-01", requests=59, builds=6, crashes=1000)
            with patch.object(store, "now", return_value=first + dt.timedelta(days=30)):
                store.prune(db)
                preview = store.overview(db, True, False, rates=rates)["usage"]
                self.assertEqual(preview["month"], "2026-07")
                self.assertEqual(preview["estimateCents"], 109)
                self.assertEqual([line["over"] for line in preview["items"]], [2**30, 50, 0, 1])
            with patch.object(store, "now", return_value=first + dt.timedelta(days=31)):
                self.assertEqual(store.overview(db, True, False, rates=rates)["usage"]["estimateCents"], 0)
                store.prune(db)
                self.assertEqual(db.execute("SELECT count(*) FROM usage").fetchone()[0], 0)
        for invalid in [True, -1, 1.1, "10", 2**53]:
            path.write_text(json.dumps(dict(rates, bytes={"included": invalid, "cents": 0})))
            with self.assertRaises(ValueError):
                meter.load(path)
        for invalid in ["{}", '{"bytes":0,"bytes":1}', "[]" + " " * 16384]:
            path.write_text(invalid)
            with self.assertRaises(ValueError):
                meter.load(path)

    def test_multibuild_registration_and_retry(self):
        dest = f"https://{self.host}/releases/ink"
        name = "Ink-1.0.0-windows-x64"
        feed = APP + ".appinstaller"
        receipt = self.root / (name + ".json")
        hashes = {}
        for filename in (name + ".zip", name + ".msix", feed):
            body = filename.encode()
            hashes[filename] = hashlib.sha256(body).hexdigest()
            self.upload("/releases/ink/beta/" + filename, body)
        report = dict(id=APP, name="Ink", version="1.0.0", platform="windows", channel="beta",
                      thumbprint="F" * 40, feed=dest + "/beta/" + feed, sourceCommit="a" * 40,
                      workflowRun=1234, sha256=hashes, private="must stay local")
        receipt.write_text(json.dumps(report))
        for token in (None, self.admin, self.health):
            self.assertEqual(self.request("POST", "/v1/builds", {}, token)[0], 401)
        with patch.dict(os.environ, CAPILLARY_PUBLISH_TOKEN=self.publish), \
                patch.object(http.client, "HTTPSConnection", http.client.HTTPConnection), \
                patch.object(store, "register_build", wraps=store.register_build) as register:
            with ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(lambda _: register_build.register(dest, receipt), range(4)))
            payload = register.call_args.args[1]
            self.assertNotIn("private", payload)
            self.assertNotIn("thumbprint", payload)
            with self.assertRaises(ValueError):
                register_build.register("https://example.invalid/releases/ink", receipt)
            receipt.write_text(json.dumps(dict(report, workflowRun=None)))
            with self.assertRaises(ValueError):
                register_build.register(dest, receipt)
        self.restart()
        row, = self.overview()["builds"]
        self.assertEqual((row["workflowRun"], row["currentFeed"]), (1234, 1))
        for changes, status in [({"sourceCommit": "b" * 40}, 409), ({"command": "anything"}, 400),
                                ({"directory": "/releases/../beta"}, 400), ({"workflowRun": True}, 400),
                                ({"workflowRun": 2345, "sha256": {**hashes, feed: "0" * 64}}, 409)]:
            self.assertEqual(self.request("POST", "/v1/builds", dict(payload, **changes), self.publish)[0], status)
        self.upload(row["feed"], b"new feed", '"' + hashes[feed] + '"')
        self.assertEqual(self.overview()["builds"][0]["currentFeed"], 0)
        self.assertEqual(self.usage()["builds"], 1)

    def test_macos_stable_registration_with_deltas(self):
        dest = f"https://{self.host}/releases/ink"
        base = "Ink Editor-2.0.0-macos-arm64"
        feed = APP + ".xml"
        hashes = {}
        for filename in [base + ".zip", base + ".dmg", base + "-from-1.0.0.delta", feed]:
            body = filename.encode()
            hashes[filename] = hashlib.sha256(body).hexdigest()
            self.upload("/releases/ink/" + publish_hosts.quote(filename), body)
        receipt = self.root / "mac.json"
        receipt.write_text(json.dumps(dict(id=APP, name="Ink Editor", version="2.0.0",
            platform="macos", channel="stable", submissions={"app": "app-id", "dmg": "dmg-id"},
            feed=dest + "/" + feed, sourceCommit="b" * 40, workflowRun=4567, sha256=hashes)))
        with patch.dict(os.environ, CAPILLARY_PUBLISH_TOKEN=self.publish), \
                patch.object(http.client, "HTTPSConnection", http.client.HTTPConnection):
            register_build.register(dest, receipt)
        build, = self.overview()["builds"]
        self.assertEqual((build["platform"], build["feed"]), ("macos", "/releases/ink/" + feed))
        self.assertNotIn("submissions", build)
