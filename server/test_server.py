"""Protocol and persistence tests. All sockets bind ephemeral loopback ports."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stdout
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import secrets
import socket
import tempfile
import threading
import unittest
from unittest.mock import patch

import main
import store
from store import diagnostics, publish_hosts
import publishing
import updates

FILE = "/releases/ink/beta/Ink%20Editor-1.0.0.msix"
APP = "dev.capillary.ink"
MIME = {"Content-Type": "application/msix", "Cache-Control": "public, max-age=31536000, immutable"}
CREATE = {**MIME, "If-None-Match": "*"}


class OriginCase(unittest.TestCase):
    cloud = False

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.admin, self.publish = secrets.token_hex(32), secrets.token_hex(32)
        self.health = secrets.token_hex(32)
        self.start()

    def start(self, enabled=True):
        self.server = main.Server(self.root, 0, self.admin, self.publish,
                                  cloud=self.cloud, licensing=enabled, crashes=enabled, max_upload_mib=1,
                                  config=enabled, adoption=enabled, rollouts=enabled, health=self.health)
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        self.host = "127.0.0.1:%d" % self.server.server_port
        thread = threading.Thread(target=self.server.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def restart(self, enabled=True):
        # Drain workers, including analytics recorded after writing the last byte.
        self.server.shutdown()
        self.server.server_close()
        self.start(enabled)

    def request(self, method, path, data=None, token=None, **fields):
        if token:
            fields["Authorization"] = "Bearer " + token
        if isinstance(data, dict):
            data = json.dumps(data).encode()
            fields["Content-Type"] = "application/json"
        with closing(http.client.HTTPConnection(self.host, timeout=5)) as conn:
            conn.request(method, path, data, fields)
            with conn.getresponse() as response:
                return response.status, response.headers, response.read()

    def post(self, path, data, status=204, admin=False):
        code, _, body = self.request("POST", "/v1/" + path, data, self.admin if admin else None)
        self.assertEqual(code, status, body)
        return json.loads(body) if body else None

    def overview(self):
        code, headers, body = self.request("GET", "/v1/admin/overview", token=self.admin)
        self.assertEqual(code, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        return json.loads(body)


class Origin(OriginCase):
    def test_tokens_disabled_features_and_login(self):
        for tokens in [(None, self.publish), (self.admin, self.admin), ("short", self.publish)]:
            with self.assertRaises(ValueError):
                main.Server(self.root, 0, *tokens)
        for token in (None, self.publish):
            self.assertEqual(self.request("GET", "/v1/admin/overview", token=token)[0], 401)
        for token in (None, self.admin):
            self.assertEqual(self.request("PUT", FILE, b"abc", token, **CREATE)[0], 401)
        code, headers, body = self.request("GET", "/")
        self.assertEqual(code, 200)
        self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        self.assertNotIn(self.admin.encode(), body)
        for asset in ("/dashboard.css", "/dashboard.js"):
            self.assertEqual(self.request("GET", asset)[0], 200)
        self.start(enabled=False)
        self.assertIsNone(self.overview()["crashes"])
        self.assertIsNone(self.overview()["licenses"])
        self.post("crashes", {}, 404)
        self.post("admin/issue", {}, 404, True)
        self.post("licenses/activate", {}, 404)

    def test_custom_provider_and_restart(self):
        # Exercise actual request construction. Only replace TLS termination.
        with patch.dict(os.environ, CAPILLARY_PUBLISH_TOKEN=self.publish), \
                patch.object(http.client, "HTTPSConnection", http.client.HTTPConnection):
            remote = publish_hosts.Custom(f"https://{self.host}/releases/ink/beta")
            for suffix, mime in publish_hosts.TYPES.items():
                file = self.root / ("Ink Editor" + suffix)
                file.write_bytes(b"first")
                self.assertEqual(remote.read(file.name), (None, None))
                remote.write(file, None)
                digest = hashlib.sha256(b"first").hexdigest()
                self.assertEqual(remote.read(file.name), (digest, '"' + digest + '"'))
                url = remote.prefix + publish_hosts.quote(file.name)
                status, headers, _ = self.request("HEAD", url)
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], mime)
                self.assertEqual(headers["Cache-Control"], publish_hosts.cache(file))
            with self.assertRaisesRegex(ValueError, "HTTP 412"):
                remote.write(file, None)
            file.write_bytes(b"second")
            remote.write(file, '"' + digest + '"')
            with self.assertRaisesRegex(ValueError, "HTTP 412"):
                remote.write(file, '"' + digest + '"')
        self.assertEqual(self.overview()["days"], [])
        self.restart()
        self.assertEqual(self.request("GET", url)[2], b"second")
        self.assertEqual(len(self.overview()["files"]), len(publish_hosts.TYPES))

    def test_ranges_revalidation_pause_and_counters(self):
        code, headers, _ = self.request("PUT", FILE, b"0123456789", self.publish, **CREATE)
        self.assertEqual(code, 201)
        etag = headers["ETag"]
        for value, body, span in [("2-4", b"234", "2-4"), ("7-", b"789", "7-9"),
                                  ("-1", b"9", "9-9"), ("8-88", b"89", "8-9")]:
            code, headers, actual = self.request("GET", FILE, Range="bytes=" + value, **{"If-Range": etag})
            self.assertEqual((code, actual), (206, body))
            self.assertEqual(headers["Content-Range"], "bytes " + span + "/10")
            self.assertEqual(int(headers["Content-Length"]), len(body))
        for invalid in ("10-", "-0", "8-2", "-", "0-1,3-4"):
            code, headers, _ = self.request("GET", FILE, Range="bytes=" + invalid)
            self.assertEqual(code, 416)
            self.assertEqual(headers["Content-Range"], "bytes */10")
        self.assertEqual(self.request("GET", FILE, **{"If-None-Match": "W/" + etag})[0], 304)
        self.assertEqual(self.request("GET", FILE, Range="bytes=0-1", **{"If-Range": '"old"'})[0], 200)
        self.assertEqual(self.request("HEAD", FILE)[2], b"")
        self.restart()
        row = self.overview()["files"][0]
        self.assertEqual((row["requests"], row["bytes"]), (5, 19))
        update = dict(path=row["path"], paused=True, sha256=row["sha256"])
        self.post("admin/availability", update, 401)
        self.post("admin/availability", dict(update, sha256="old"), 409, True)
        self.post("admin/availability", update, admin=True)
        self.assertEqual(self.request("GET", FILE)[0], 404)
        self.assertEqual(self.request("GET", FILE, token=self.publish)[0], 200)
        self.post("admin/availability", dict(update, paused=False), admin=True)
        self.assertEqual(self.request("GET", FILE)[0], 200)

    def test_paths_limits_and_atomic_create(self):
        for bad in ("../x.msix", "%2e./x.msix", "%2fx.msix", "a%5Cb.msix", "x%00.msix",
                    "x.msix?secret", "x.json", "x.htm", "x%0d%0a.msix", "a/b/%2e%2e"):
            self.assertEqual(self.request("PUT", "/releases/" + bad, b"x", self.publish, **CREATE)[0], 404)
        self.assertEqual(self.request("PUT", FILE, b"x", self.publish, **MIME)[0], 428)
        self.assertEqual(self.request("PUT", FILE, b"x", self.publish, **{"If-None-Match": "*"})[0], 415)
        self.assertEqual(self.request("PUT", FILE, b"x", self.publish,
                                      **CREATE, **{"Content-Length": "1048577"})[0], 413)
        self.assertEqual(self.overview()["files"], [])
        with ThreadPoolExecutor(max_workers=6) as pool:
            codes = list(pool.map(lambda n: self.request("PUT", FILE, bytes([n]), self.publish, **CREATE)[0],
                                  range(6)))
        self.assertEqual(sorted(codes), [201] + [412] * 5)
        self.assertEqual(self.request("GET", FILE)[2], bytes([codes.index(201)]))
        self.assertEqual(len(list((self.root / "blobs").iterdir())), 1)

    def test_interrupted_upload_and_competing_promotions(self):
        path = "/releases/ink/dev.capillary.ink.xml"
        feed = {"Content-Type": "application/rss+xml", "Cache-Control": "no-cache"}
        code, headers, _ = self.request("PUT", path, b"original", self.publish,
                                        **feed, **{"If-None-Match": "*"})
        self.assertEqual(code, 201)
        feed["If-Match"] = headers["ETag"]
        with closing(http.client.HTTPConnection(self.host, timeout=5)) as conn:
            conn.request("PUT", path, b"short", {**feed, "Content-Length": "300",
                                                 "Authorization": "Bearer " + self.publish})
            conn.sock.shutdown(socket.SHUT_WR)
            with conn.getresponse() as response:
                self.assertEqual(response.status, 400)
        self.assertEqual(self.request("GET", path)[2], b"original")
        self.assertEqual(len(list((self.root / "blobs").iterdir())), 1)
        feeds = [b"first", b"second"]
        with ThreadPoolExecutor(max_workers=2) as pool:
            codes = list(pool.map(lambda item: self.request("PUT", path, item, self.publish, **feed)[0], feeds))
        self.assertEqual(sorted(codes), [204, 412])
        self.assertEqual(self.request("GET", path)[2], feeds[codes.index(204)])
        self.restart()
        self.assertEqual(self.overview()["days"][0]["feeds"], 2)

    def test_diagnostics_and_retention(self):
        day = store.now().date().isoformat()
        event = diagnostics.record(day, "EXC_BAD_ACCESS", "1.2.3")
        data = dict(appId=APP, platform="macos", crashes=[event, event])
        endpoint = diagnostics.collector(f"https://{self.host}/v1/crashes")
        with patch.object(http.client, "HTTPSConnection", http.client.HTTPConnection):
            diagnostics.send_summary(endpoint, json.dumps(data).encode())
        for bad in [dict(event, log="private"), dict(event, date="2025-02-30"), dict(event, cause="private"),
                    dict(event, version="beta"), dict(event, date="2026-12-12 hostname"), {}]:
            self.post("crashes", dict(data, crashes=[event, bad]), 400)
        self.post("crashes", dict(data, crashes=[event] * 101), 400)
        self.post("crashes", dict(data, machine="private"), 400)
        self.post("crashes", dict(data, platform="linux"), 400)
        self.post("crashes", dict(data, platform="linux", crashes=[diagnostics.record(day, "SIGSEGV")]))
        self.post("crashes", dict(data, platform="windows",
                                  crashes=[diagnostics.record(day, "access violation", "1.0.2.0")]))
        self.assertEqual(sorted(row["reports"] for row in self.overview()["crashes"]), [1, 1, 2])
        with closing(store.connect(self.root)) as db:
            db.execute("UPDATE crashes SET received='2000-01-01'")
            store.prune(db)
            self.assertEqual(db.execute("SELECT count(*) FROM crashes").fetchone()[0], 0)

    def test_license_seats_scoping_and_revocation(self):
        self.post("admin/issue", dict(appId=APP, seats=True), 400, True)
        result = self.post("admin/issue", dict(appId=APP, seats=1), 201, True)
        devices = [dict(appId=APP, key=result["key"], deviceId=secrets.token_hex(16)) for _ in range(4)]
        with ThreadPoolExecutor(max_workers=4) as pool:
            codes = list(pool.map(lambda d: self.request("POST", "/v1/licenses/activate", d)[0], devices))
        self.assertEqual(sorted(codes), [200, 409, 409, 409])
        active = devices[codes.index(200)]
        self.assertTrue(self.post("licenses/activate", active, 200)["active"])
        self.assertTrue(self.post("licenses/validate", active, 200)["active"])
        self.post("licenses/validate", dict(active, appId="dev.other"), 403)
        self.assertEqual(self.overview()["licenses"][0]["used"], 1)
        with closing(store.connect(self.root)) as db:
            dump = "\n".join(db.iterdump())
            self.assertNotIn(active["key"], dump)
            self.assertNotIn(active["deviceId"], dump)
        self.assertFalse(self.post("licenses/deactivate", active, 200)["active"])
        self.post("licenses/validate", active, 403)
        self.post("licenses/activate", devices[0], 200)
        self.post("admin/revoke", {"id": result["id"]}, admin=True)
        self.post("licenses/validate", devices[0], 403)
        self.post("licenses/activate", active, 403)
        self.assertEqual(self.overview()["licenses"][0]["used"], 0)

    def test_cloud_disabled_and_auth_boundaries(self):
        for bad in (self.publish, self.admin, "", "weak"):
            with self.assertRaises(ValueError):
                main.Server(self.root, 0, self.admin, self.publish, rollouts=True, health=bad)
        for token in (None, self.admin, self.publish):
            self.assertEqual(self.request("POST", "/v1/health", {}, token)[0], 401)
        for token in (None, self.health, self.publish):
            for path in ("config", "rollout"):
                self.assertEqual(self.request("POST", "/v1/admin/" + path, {}, token)[0], 401)
        self.assertEqual(self.request("POST", "/v1/health", {"action": "remove"}, self.health)[0], 400)
        self.post("admin/rollout", dict(action="probe"), 400, True)
        self.restart(False)
        for key in ("settings", "adoption", "rollouts"):
            self.assertIsNone(self.overview()[key])
        self.assertEqual(self.request("GET", "/v1/config/" + APP)[0], 404)
        self.post("adoption", {}, 404)
        self.post("admin/config", {}, 404, True)
        self.post("admin/rollout", {}, 404, True)
        self.assertEqual(self.request("POST", "/v1/health", {}, self.health)[0], 404)

    def test_guard_requires_explicit_monitor_and_enrollment(self):
        self.health = None
        self.restart()
        staged = self.feed()
        self.assertFalse(self.overview()["health"])
        settings = dict(staged, action="set", percent=10, threshold=3)
        self.post("admin/rollout", settings, 409, True)
        self.post("admin/rollout", dict(settings, threshold=0), admin=True)
        self.post("health", dict(self.snapshot(), sequence=1, healthy=False), 404)
        self.assertEqual(self.overview()["rollouts"][0]["percent"], 10)
        self.post("admin/rollout", dict(staged, action="enroll", path=FILE), 400, True)

    def test_settings_scope_types_and_concurrency(self):
        path = "/v1/config/" + APP
        self.assertEqual(self.request("GET", path)[0], 404)
        settings = dict(appId=APP, revision=0, flags={"export": True},
                        config={"zoom": 1.5, "limit": 12, "title": "Ink", "compact": False})
        for bad in [dict(flags={"test": 1}), dict(config={"url": ["file"]}), dict(config={"x": None}),
                    dict(config={"bad": float("inf")}), dict(config={"bad": 2**53}),
                    dict(config={"value": "x" * 1025}), dict(config={"__proto__": 1}),
                    dict(config={"a": "\ud800"}), dict(revision=False), dict(appId="not an app"),
                    dict(extra=True), dict(flags={"f%d" % i: True for i in range(101)})]:
            self.post("admin/config", dict(settings, **bad), 400, True)
        self.post("admin/config", settings, admin=True)
        self.post("admin/config", settings, 409, True)
        status, headers, body = self.request("GET", path)
        self.assertEqual((status, headers["Cache-Control"]), (200, "no-store"))
        self.assertEqual(json.loads(body), dict(settings, revision=1))
        self.assertEqual(self.request("GET", "/v1/config/dev.other")[0], 404)
        proposals = [dict(settings, revision=1, flags={"export": val}) for val in (True, False)]
        with ThreadPoolExecutor(max_workers=2) as pool:
            codes = list(pool.map(lambda p: self.request("POST", "/v1/admin/config", p, self.admin)[0], proposals))
        self.assertEqual(sorted(codes), [204, 409])
        self.restart()
        self.assertEqual(self.overview()["settings"], [dict(proposals[codes.index(204)], revision=2)])

    def test_consent_report_shape_and_retention(self):
        report = dict(appId=APP, channel="beta", platform="windows", version="1.2.3")
        for bad in [dict(deviceId="private"), dict(platform="ios"), dict(version="v1"),
                    dict(channel="unknown"), dict(version=123), dict(day="2000-01-01")]:
            self.post("adoption", dict(report, **bad), 400)
        self.post("adoption", report)
        self.post("adoption", report)
        self.post("adoption", dict(report, version="1.3.0"))
        self.post("adoption", dict(report, channel="stable"))
        self.restart()
        rows = self.overview()["adoption"]
        self.assertEqual(sorted((r["channel"], r["version"], r["reports"]) for r in rows),
                         [("beta", "1.2.3", 2), ("beta", "1.3.0", 1), ("stable", "1.2.3", 1)])
        with closing(store.connect(self.root)) as db:
            self.assertNotIn("private", "\n".join(db.iterdump()))
            db.execute("UPDATE adoption SET day='2000-01-01'")
            store.prune(db)
        self.assertEqual(self.overview()["adoption"], [])

    def feed(self, suffix=".xml"):
        path = "/releases/ink/" + APP + suffix
        self.headers = {"Content-Type": publish_hosts.TYPES[suffix], "Cache-Control": "no-cache"}
        status, headers, _ = self.request("PUT", path, b"baseline", self.publish,
                                          **self.headers, **{"If-None-Match": "*"})
        self.assertEqual(status, 201)
        base = dict(path=path, sha256=headers["ETag"].strip('"'), revision=None)
        self.post("admin/rollout", dict(base, action="enroll"), admin=True)
        self.post("admin/rollout", dict(base, action="enroll"), 409, True)
        with patch.dict(os.environ, CAPILLARY_PUBLISH_TOKEN=self.publish), \
                patch.object(http.client, "HTTPSConnection", http.client.HTTPConnection):
            remote = publish_hosts.Custom(f"https://{self.host}/releases/ink")
            file = self.root / (APP + suffix)
            file.write_bytes(b"candidate")
            remote.write(file, remote.read(file.name)[1])
            self.assertEqual(remote.read(file.name)[0], hashlib.sha256(b"candidate").hexdigest())
        return self.snapshot()

    def snapshot(self):
        item, = self.overview()["rollouts"]
        return {name: item[name] for name in ("path", "sha256", "revision")}

    def test_cohorts_conditional_reads_freeze_and_promote(self):
        staged = self.feed()
        path = staged["path"]
        cohort = lambda n: {"X-Capillary-Cohort": str(n)}
        self.assertEqual(self.request("GET", path, **cohort(0))[2], b"baseline")
        for percent in (-1, True, 101, 0.5):
            self.post("admin/rollout", dict(staged, action="set", percent=percent, threshold=0), 400, True)
        self.post("admin/rollout", dict(staged, action="set", percent=25, threshold=0), admin=True)
        self.post("admin/rollout", dict(staged, action="rollback"), 409, True)
        self.post("admin/rollout", dict(self.snapshot(), action="remove"), 409, True)
        for n in ("", -1, "01", 100, "private"):
            self.assertEqual(self.request("GET", path, **cohort(n))[0], 400)
        for n in (0, 24, 25, 99):
            status, headers, body = self.request("GET", path, **cohort(n))
            self.assertEqual((status, body), (200, b"candidate" if n < 25 else b"baseline"))
            self.assertIn("X-Capillary-Cohort", headers["Vary"])
            self.assertEqual(headers["Cache-Control"], "private, no-store")
            self.assertEqual(headers["ETag"], '"' + hashlib.sha256(body).hexdigest() + '"')
            self.assertEqual(self.request("HEAD", path, **cohort(n))[1]["Content-Length"], str(len(body)))
            self.assertEqual(self.request("GET", path, Range="bytes=2-4", **cohort(n))[2], body[2:5])
            self.assertEqual(self.request("GET", path, **cohort(n), **{"If-None-Match": headers["ETag"]})[0], 304)
        self.assertEqual(self.request("GET", path, **cohort(0), **{"If-None-Match": headers["ETag"]})[0], 200)
        replace = {**self.headers, "If-Match": '"' + staged["sha256"] + '"'}
        self.assertEqual(self.request("PUT", path, b"third", self.publish, **replace)[0], 409)
        self.restart(False)
        self.assertEqual(self.request("GET", path)[2], b"baseline")
        self.assertEqual(self.request("PUT", path, b"third", self.publish, **replace)[0], 409)
        self.restart()
        self.post("admin/rollout", dict(self.snapshot(), action="set", percent=100, threshold=0), admin=True)
        self.assertEqual(self.request("GET", path)[2], b"candidate")
        self.assertEqual(self.request("PUT", path, b"third", self.publish, **replace)[0], 204)
        self.assertEqual(self.request("GET", path, **cohort(0))[2], b"candidate")
        self.post("admin/rollout", dict(self.snapshot(), action="rollback"), admin=True)
        self.assertEqual(self.request("GET", path, token=self.publish)[2], b"candidate")
        self.post("admin/rollout", dict(self.snapshot(), action="remove"), admin=True)
        self.assertIsNone(self.overview()["rollouts"][0]["status"])

    def test_publisher_recovery_after_server_rollback(self):
        # Exercise the real publisher, history checks and Windows feed generator with disposable artifacts.
        project = self.root / "ink"
        project.mkdir()
        url = f"https://{self.host}/releases/ink"
        feed = APP + ".appinstaller"
        path = "/releases/ink/" + feed
        args = argparse.Namespace(provider="custom", destination=url, channel="stable", dry_run=False,
                                  project=project, command="rollback")

        def publish(version):
            config = dict(id=APP, name="Ink", version=version, updates={"url": url})
            (project / "capillary.json").write_text(json.dumps(config))
            base = f"Ink-{version}-windows-x64"
            for suffix in (".zip", ".msix"):
                (project / (base + suffix)).write_bytes((version + suffix).encode())
            identity = updates.windows_identity(config, "CN=Test")
            updates.windows_feed(config, identity, base + ".msix", feed).write(project / feed)
            hashes = {name: hashlib.sha256((project / name).read_bytes()).hexdigest()
                      for name in (base + ".msix", base + ".zip", feed)}
            receipt = project / "receipt.json"
            receipt.write_text(json.dumps(dict(config, platform="windows", channel="stable", thumbprint="a"*40,
                                               feed=url + "/" + feed, sha256=hashes)))
            publishing.publish(project, [receipt], args)
            return (project / feed).read_bytes()

        with patch.object(Path, "home", return_value=self.root), redirect_stdout(io.StringIO()), \
                patch.dict(os.environ, CAPILLARY_PUBLISH_TOKEN=self.publish), \
                patch.object(http.client, "HTTPSConnection", http.client.HTTPConnection):
            baseline = publish("1.0.0")
            log = publishing.log_path({"id": APP}, publishing.destination(args))
            args.record = publishing.record_id(publishing.records(log)[0])
            self.post("admin/rollout", dict(self.snapshot(), action="enroll"), admin=True)
            candidate = publish("1.0.1")
            self.assertEqual(self.request("GET", path)[2], baseline)
            self.post("admin/rollout", dict(self.snapshot(), action="set", percent=100, threshold=0), admin=True)
            self.assertEqual(self.request("GET", path)[2], candidate)
            self.post("admin/rollout", dict(self.snapshot(), action="rollback"), admin=True)
            self.assertEqual(self.request("GET", path)[2], baseline)
            with self.assertRaisesRegex(ValueError, "Live feed differs"):
                publish("1.0.2")
            publishing.restore(args)
            fixed = publish("1.0.2")
            self.assertEqual(self.request("GET", path)[2], baseline)
            self.assertEqual(self.request("GET", path, token=self.publish)[2], fixed)

    def test_health_guard_replays_pause_and_atomic_restore(self):
        staged = self.feed(".appinstaller")
        path = staged["path"]
        update = dict(staged, action="set", percent=100, threshold=3)
        for invalid in (True, 1, 2, 101):
            self.post("admin/rollout", dict(update, threshold=invalid), 400, True)
        self.post("admin/rollout", update, admin=True)
        current = self.snapshot()

        def signal(seq, healthy=False, **fields):
            return self.request("POST", "/v1/health", dict(current, sequence=seq, healthy=healthy, **fields),
                                self.health)

        self.assertEqual(signal(1, revision=staged["revision"])[0], 409)
        self.assertEqual(signal(1, sha256="bad")[0], 409)
        self.assertEqual(signal(1, healthy=0)[0], 400)
        self.assertEqual(signal(2)[0], 409)
        pause = dict(path=path, sha256=current["sha256"], paused=True)
        self.post("admin/availability", pause, admin=True)
        self.assertEqual(self.request("GET", path)[0], 404)
        self.assertEqual(signal(1)[0], 409)
        self.post("admin/availability", dict(pause, paused=False), admin=True)
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(lambda _: signal(1)[0], range(4))), [200, 409, 409, 409])
        self.assertEqual(json.loads(signal(2, True)[2])["failures"], 0)
        self.assertEqual(json.loads(signal(3)[2])["failures"], 1)
        self.restart()
        self.assertEqual(json.loads(signal(4)[2])["failures"], 2)
        self.assertEqual(self.request("GET", path)[2], b"candidate")
        old = self.root / "blobs" / hashlib.sha256(b"baseline").hexdigest()
        old.write_bytes(b"tampered")
        self.assertEqual(signal(5)[0], 503)
        self.assertEqual(self.request("GET", path)[2], b"candidate")
        old.write_bytes(b"baseline")
        self.assertEqual(json.loads(signal(5)[2]), dict(rolledBack=True, failures=3, sequence=5))
        self.assertEqual(signal(6)[0], 409)
        self.restart()
        self.assertEqual(self.overview()["rollouts"][0]["status"], "autoRolledBack")
        for token in (None, self.publish):
            self.assertEqual(self.request("GET", path, token=token)[2], b"baseline")


if __name__ == "__main__":
    unittest.main()
