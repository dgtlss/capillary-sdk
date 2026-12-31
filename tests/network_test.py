"""Exercise the CLI against disposable IPv4 loopback fixtures only."""
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from urllib.parse import parse_qs

ROOT = Path(__file__).resolve().parents[1]
CLI = [sys.executable, ROOT / "capillary", "network"]


class Fixture(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def reply(self, data, status=200, **headers):
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        for key, value in headers.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        form = parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        self.server.calls.append((self.path, form))
        status = 200
        if self.path == "/device":
            data = {"device_code": "private-device", "user_code": "CHECK-123", "expires_in": 60,
                    "interval": 1, "verification_uri": self.server.base + "/verify"}
        elif self.path == "/token":
            if self.server.pending:
                self.server.pending = False
                data, status = {"error": "authorization_pending"}, 400
            else:
                data = {"token_type": "bearer", "access_token": "private-token", "refresh_token": "private-refresh"}
        else:
            data, status = {"error": "access_denied", "error_description": "private-detail"}, 400
        self.reply(json.dumps(data).encode(), status, **{"Content-Type": "application/json"})

    def do_GET(self):
        self.server.calls.append((self.path, dict(self.headers)))
        if self.path == "/stream":
            self.send_response(200)
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            self.wfile.write(b"3\r\nabc\r\n")
            if self.server.resume.wait(15):
                try:
                    self.wfile.write(b"3\r\n\x00de\r\n0\r\n\r\n")
                except OSError:
                    pass  # cancelled transfer
        elif self.path == "/redirect":
            self.reply(b"private-detail", 302, Location=self.server.base + "/forbidden")
        elif self.path == "/stall":
            self.server.resume.wait(5)
        elif self.path == "/retry":
            if self.server.pending:
                self.server.pending = False
                self.reply(b"private-detail", 503)
            else:
                self.reply(b"retry worked")
        elif self.path == "/snapshot":
            if not self.server.pending:
                self.reply(b"private-detail", 500)
            elif self.headers.get("If-None-Match") == '"v1"':
                self.reply(b"", 304)
            else:
                self.reply(b"first", ETag='"v1"')
        elif self.path == "/resource":
            self.reply(b'{"authorized":true}' if self.headers.get("Authorization") == "Bearer private-token" else b"")
        elif self.path in ("/ws", "/listen"):
            # RFC 6455 handshake and one short masked client frame.
            key = self.headers["Sec-WebSocket-Key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
            self.send_response(101)
            self.send_header("Connection", "Upgrade")
            self.send_header("Upgrade", "websocket")
            self.send_header("Sec-WebSocket-Accept", base64.b64encode(hashlib.sha1(key.encode()).digest()).decode())
            self.end_headers()
            if self.path == "/listen":
                self.wfile.write(b"\x81\x05world\x82\x02\xff\x00")
                self.close_connection = True
                return
            self.connection.settimeout(5)
            first, length = self.rfile.read(2)
            mask = self.rfile.read(4)
            payload = self.rfile.read(length & 127)
            if first == 129 and length == 133 and bytes(b ^ mask[i % 4] for i, b in enumerate(payload)) == b"hello":
                self.wfile.write(b"\x81\x05world\x82\x02\xff\x00")
            self.close_connection = True
        else:
            self.reply(b"private-detail", 403)


class NetworkCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="network cli ")
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name).resolve() / "project"
        self.project.mkdir()
        self.config = self.project / "network.json"
        self.manifest = self.project / "capillary.json"
        self.manifest.write_text(json.dumps({"name": "Test", "id": "test.capillary.network", "version": "0.1.0"}))

    def cli(self, *args, fails=False, data=b""):
        result = subprocess.run([*CLI, *args], cwd=self.project, input=data, capture_output=True, timeout=180)
        self.assertEqual(result.returncode, int(fails), (result.stdout, result.stderr))
        self.assertNotIn(b"Traceback", result.stderr)
        self.assertNotIn(b"private-", result.stderr + result.stdout)
        return result

    def configure(self, entry):
        self.config.write_text(json.dumps({"endpoints": {"sample": entry}}))

    def fixture(self):
        if not shutil.which("go"):
            self.skipTest("optional Go toolkit")
        server = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        server.calls = []
        server.pending = True
        server.resume = threading.Event()
        server.base = f"http://127.0.0.1:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.addCleanup(server.resume.set)
        return server


class NetworkTests(NetworkCase):
    def test_offline(self):
        original = self.manifest.read_bytes()
        self.assertEqual(json.loads(self.cli("inspect", "--json").stdout), {"configured": False})
        self.cli("stream", "sample", fails=True)
        self.cli("init")
        self.cli("init", fails=True)
        self.assertEqual(self.manifest.read_bytes(), original)
        entry = {"kind": "stream", "url": "https://private-host.example/read"}
        self.configure(entry)
        info = json.loads(self.cli("inspect", "--json").stdout)
        self.assertEqual(info["endpoints"]["sample"], {"kind": "stream", "maxBytes": 1048576,
                                                       "timeoutSeconds": 15, "loopback": False})
        for change in ({"maxBytes": True}, {"maxBytes": 1 << 25}, {"timeoutSeconds": 0}, {"clientSecret": "x"},
                       {"url": "http://localhost:9999"}, {"url": "https://user:pass@test.example/path"},
                       {"url": "https://test.example/?token=private-value"}, {"url": "ws://127.0.0.1:8080"},
                       {"url": "http://127.0.0.1.example:8080"}, {"url": "https://example.org/../other"}):
            with self.subTest(change=change):
                self.configure({**entry, **change})
                self.cli("inspect", fails=True)
        self.config.write_text('{"endpoints":{}, "endpoints":{}}')
        self.cli("inspect", fails=True)
        if os.name != "nt":
            self.config.unlink()
            self.config.symlink_to(self.manifest)
            self.cli("inspect", fails=True)

    def test_stream(self):
        server = self.fixture()
        entry = {"kind": "stream", "url": server.base + "/stream", "maxBytes": 6}
        self.configure(entry)
        args = ("stream", "sample", "--allow-loopback")
        self.cli("stream", "sample", fails=True)
        self.cli("stream", "other", "--allow-loopback", fails=True)
        self.cli("oauth", "sample", "--allow-loopback", fails=True)
        self.assertFalse(server.calls)
        with subprocess.Popen([*CLI, *args], cwd=self.project, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE) as process:
            try:
                self.assertEqual(process.stdout.read(3), b"abc")
            finally:
                server.resume.set()
            self.assertEqual(process.stdout.read(), b"\x00de")
            self.assertEqual(process.wait(10), 0, process.stderr.read())
        self.configure({**entry, "maxBytes": 4})
        self.assertEqual(self.cli(*args, fails=True).stdout, b"abc\x00")
        self.configure({**entry, "url": server.base + "/redirect"})
        self.cli(*args, fails=True)
        self.assertEqual([path for path, _ in server.calls], ["/stream", "/stream", "/redirect"])
        server.resume.clear()
        self.configure({**entry, "url": server.base + "/stall", "timeoutSeconds": 1})
        self.cli(*args, fails=True)
        self.assertFalse(server.resume.is_set())

    def test_socket(self):
        server = self.fixture()
        entry = {"kind": "socket", "url": server.base.replace("http:", "ws:") + "/ws", "maxBytes": 7}
        self.configure(entry)
        args = ("socket", "sample", "--allow-loopback", "--send", "--messages", "2")
        self.cli(*args, data=b"too long", fails=True)
        self.cli(*args, data=b"\xff", fails=True)
        self.assertFalse(server.calls)
        lines = self.cli(*args, data=b"hello").stdout.splitlines()
        self.assertEqual(list(map(json.loads, lines)), [{"text": "world"}, {"binary": "/wA="}])
        self.configure({**entry, "maxBytes": 6})
        self.assertEqual(json.loads(self.cli(*args, data=b"hello", fails=True).stdout), {"text": "world"})

    def test_device_flow(self):
        server = self.fixture()
        entry = {"kind": "oauth", "url": server.base + "/resource", "clientID": "fixture",
                 "deviceURL": server.base + "/device", "tokenURL": server.base + "/token",
                 "verificationURL": server.base + "/verify", "scopes": ["notes:read"]}
        self.configure(entry)
        args = ("oauth", "sample", "--allow-loopback")
        result = self.cli(*args)
        self.assertEqual(json.loads(result.stdout), {"authorized": True})
        self.assertIn(b"CHECK-123", result.stderr)
        self.assertEqual([p for p, _ in server.calls], ["/device", "/token", "/token", "/resource"])
        self.assertEqual(server.calls[0][1], {"client_id": ["fixture"], "scope": ["notes:read"]})
        self.assertEqual(server.calls[1][1]["device_code"], ["private-device"])
        self.assertEqual(server.calls[1][1]["grant_type"], ["urn:ietf:params:oauth:grant-type:device_code"])
        self.configure({**entry, "verificationURL": server.base + "/wrong"})
        self.assertNotIn(b"CHECK-123", self.cli(*args, fails=True).stderr)
        self.assertEqual(server.calls[-1][0], "/device")
        self.configure({**entry, "tokenURL": server.base + "/deny"})
        self.cli(*args, fails=True)
        self.assertEqual(server.calls[-1][0], "/deny")
        self.assertEqual(sorted(p.name for p in self.project.iterdir()), ["capillary.json", "network.json"])

    def test_sync(self):
        server = self.fixture()
        entry = {"kind": "sync", "url": server.base + "/snapshot", "maxBytes": 5}
        self.configure(entry)
        directory = self.project.parent / "cache"
        directory.mkdir(mode=0o700)
        target = directory / "capillary-sample.snapshot"
        args = ("sync", "sample", "--allow-loopback", "--directory", directory)
        self.cli(*args, "--runs", "1440", fails=True)
        self.cli(*args, "--interval", "0", fails=True)
        self.assertFalse(server.calls)
        lines = self.cli(*args, "--runs", "2", "--interval", "1").stdout.splitlines()
        self.assertEqual(list(map(json.loads, lines)), [{"attempt": 1, "ok": True, "updated": True},
                                                       {"attempt": 2, "ok": True, "updated": False}])
        self.assertEqual(target.read_bytes(), b"first")
        self.assertEqual(server.calls[-1][1]["If-None-Match"], '"v1"')
        server.resume.set()
        self.configure({**entry, "url": server.base + "/stream"})
        self.assertFalse(json.loads(self.cli(*args, fails=True).stdout)["ok"])
        self.assertEqual(target.read_bytes(), b"first")
        self.assertEqual(list(directory.iterdir()), [target])
        if os.name != "nt":
            self.assertEqual(target.stat().st_mode & 0o077, 0)
            target.unlink()
            target.symlink_to(self.manifest)
            self.cli(*args, fails=True)
            self.assertEqual(len(server.calls), 3)


class JobTests(NetworkCase):
    def setUp(self):
        super().setUp()
        self.directory = self.project.parent / "queue with spaces"
        self.directory.mkdir(mode=0o700)

    def jobs(self, *args, fails=False):
        return self.cli("jobs", *args, "--directory", self.directory, fails=fails).stdout

    def enqueue(self, *args):
        return json.loads(self.jobs("enqueue", "sample", "--allow-loopback", *args))["id"]

    def run_one(self, *args):
        return json.loads(self.jobs("run", "--allow-loopback", "--limit", "1", *args))

    def test_offline_jobs_and_limits(self):
        self.configure({"kind": "stream", "url": "http://127.0.0.1:1234/stream"})
        for options in (("--runs", "1"), ("--messages", "1"), ("--retries", "6"), ("--delay", "-1")):
            self.jobs("enqueue", "sample", "--allow-loopback", *options, fails=True)
        self.jobs("enqueue", "sample", fails=True)
        self.jobs("run", "--limit", "0", fails=True)
        self.jobs("run", "--wait", "86401", fails=True)
        job = self.enqueue("--delay", "3600")
        self.assertEqual(json.loads(self.jobs("list"))[0]["id"], job)
        self.jobs("result", job, fails=True)
        self.jobs("forget", job, fails=True)
        self.assertEqual(json.loads(self.jobs("cancel", job))["state"], "cancelled")
        self.jobs("forget", job)
        self.assertEqual(json.loads(self.jobs("list")), [])
        self.cli("jobs", "list", "--directory", self.project, fails=True)
        if os.name != "nt":
            self.directory.chmod(0o755)
            self.jobs("list", fails=True)
            self.directory.chmod(0o700)
        self.manifest.write_text(json.dumps({"name": "Test", "id": "other.test", "version": "1.0.0"}))
        self.jobs("list", fails=True)

    def test_endpoint_pinning_and_backoff(self):
        server = self.fixture()
        self.configure({"kind": "stream", "url": server.base + "/redirect"})
        self.enqueue()
        self.jobs("run", fails=True)
        self.configure({"kind": "stream", "url": server.base + "/retry"})
        self.assertEqual(self.run_one()["error"], "endpoint changed")
        self.assertFalse(server.calls)
        job = self.enqueue("--retries", "1")
        self.assertEqual(self.run_one()["state"], "retrying")
        self.jobs("result", job, fails=True)
        done = self.run_one("--wait", "4")
        self.assertEqual((done["state"], done["attempts"]), ("succeeded", 2))
        self.assertEqual(self.jobs("result", job), b"retry worked")
        self.assertEqual(len(server.calls), 2)
        self.jobs("forget", job)
        self.assertFalse(list(self.directory.glob("*.data")))

    def test_snapshot_validator_survives_restart_and_failure(self):
        server = self.fixture()
        self.configure({"kind": "sync", "url": server.base + "/snapshot"})
        job = self.enqueue("--runs", "3", "--interval", "1")
        self.assertEqual(self.run_one()["state"], "queued")
        self.assertEqual(self.jobs("result", job), b"first")
        second = self.run_one("--wait", "4")
        self.assertEqual((second["bytes"], second["completed"]), (0, 2))
        self.assertEqual(server.calls[-1][1]["If-None-Match"], '"v1"')
        server.pending = False
        self.assertEqual(self.run_one("--wait", "4")["state"], "failed")
        self.assertEqual(self.jobs("result", job), b"first")
        self.assertEqual(len(list(self.directory.glob("*.data"))), 1)

    def test_bounded_socket(self):
        server = self.fixture()
        self.configure({"kind": "socket", "url": server.base.replace("http:", "ws:") + "/listen", "maxBytes": 7})
        first = self.enqueue("--messages", "2")
        second = self.enqueue("--messages", "3")
        self.assertEqual(self.run_one()["id"], first)
        self.assertEqual(json.loads(self.jobs("status", second))["state"], "queued")
        self.assertEqual(list(map(json.loads, self.jobs("result", first).splitlines())),
                         [{"text": "world"}, {"binary": "/wA="}])
        self.assertEqual(self.run_one()["state"], "failed")
        self.jobs("result", second, fails=True)

    def test_progress_lock_cancel_and_crash_recovery(self):
        server = self.fixture()
        self.configure({"kind": "stream", "url": server.base + "/stream", "timeoutSeconds": 30})
        for crash in (False, True):
            job = self.enqueue()
            with subprocess.Popen([*CLI, "jobs", "run", "--directory", self.directory, "--allow-loopback"],
                                  cwd=self.project, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as process:
                try:
                    deadline = time.monotonic() + 30
                    while time.monotonic() < deadline and process.poll() is None:
                        status = json.loads(self.jobs("status", job))
                        if status["state"] == "running" and status["bytes"] == 3:
                            break
                        time.sleep(0.05)
                    else:
                        self.fail("stream did not report live progress")
                    self.jobs("run", "--allow-loopback", fails=True)
                    self.jobs("result", job, fails=True)
                    if crash:
                        process.kill()
                    else:
                        self.assertEqual(json.loads(self.jobs("cancel", job))["state"], "cancelling")
                    out, err = process.communicate(timeout=10)
                    if not crash:
                        self.assertEqual(process.returncode, 0, err)
                        self.assertEqual(json.loads(out)["state"], "cancelled")
                        self.assertFalse(list(self.directory.glob("*.data")))
                finally:
                    if process.poll() is None:
                        process.kill()
        server.resume.set()
        done = self.run_one()
        self.assertEqual((done["state"], done["attempts"]), ("succeeded", 2))
        self.assertEqual(self.jobs("result", job), b"abc\x00de")
        self.assertEqual(len(list(self.directory.glob("*.data"))), 1)

    def test_restricted_desktop_helper(self):
        server = self.fixture()
        self.configure({"kind": "sync", "url": server.base + "/snapshot"})
        self.jobs("helper", "sample", "--allow-loopback", fails=True)
        self.manifest.write_text(json.dumps({**json.loads(self.manifest.read_text()),
                                             "services": {"process": ["capillary-jobs"]}}))
        helper = Path(os.fsdecode(self.jobs("helper", "sample", "--allow-loopback")).strip())

        def ask(action, fails=False):
            reply = subprocess.run([helper], input=json.dumps(action).encode(), timeout=5, capture_output=True,
                                   env={} if os.name != "nt" else None)
            self.assertEqual(reply.returncode, int(fails), reply.stderr)
            if not fails:
                return json.loads(reply.stdout)

        self.assertEqual(ask("status"), {"state": "idle"})
        ask({"action": "submit", "url": server.base + "/forbidden"}, fails=True)
        ask("submit ../../bad", fails=True)
        waiting = ask("submit")
        self.assertEqual(waiting["state"], "waiting")
        self.assertEqual(ask("submit"), waiting)
        self.assertEqual(self.jobs("run", "--allow-loopback"), b"")
        self.jobs("run", "--desktop", "sample", fails=True)
        self.assertFalse(server.calls)
        self.assertEqual(self.run_one("--desktop", "sample")["id"], waiting["id"])
        reply = ask("status")
        self.assertEqual(reply["state"], "succeeded")
        self.assertEqual(base64.b64decode(reply["base64"]), b"first")
        self.assertEqual(len(server.calls), 1)
        self.assertNotIn(server.base, json.dumps(reply))
        self.jobs("forget", waiting["id"])
        self.assertEqual(ask("status"), {"state": "idle"})

        # A modified policy cannot redirect requests from a previously built helper.
        ask("submit")
        self.configure({"kind": "sync", "url": server.base + "/forbidden"})
        self.assertEqual(self.jobs("run", "--allow-loopback", "--desktop", "sample"), b"")
        self.assertEqual(ask("status")["state"], "waiting")
        self.configure({"kind": "sync", "url": server.base + "/snapshot"})
        request = next(self.directory.glob("desktop-*/request"))
        request.write_bytes(b'{"url":"http://127.0.0.1:1"}')
        self.jobs("run", "--allow-loopback", "--desktop", "sample", fails=True)
        self.assertEqual(len(server.calls), 1)

    @unittest.skipIf(os.name == "nt", "requires POSIX link support")
    def test_linked_queue_files_rejected(self):
        database = self.directory / "jobs.sqlite"
        database.symlink_to(self.manifest)
        self.jobs("list", fails=True)
        database.unlink()
        os.link(self.manifest, database)
        self.jobs("list", fails=True)


if __name__ == "__main__":
    unittest.main()
