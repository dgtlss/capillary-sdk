#!/usr/bin/env python3
"""Loopback origin for Capillary Server 3. Terminate HTTPS at a reverse proxy."""
import argparse
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sqlite3
import sys
import threading
from urllib.parse import unquote

import deployments
import meter
import store
from store import Problem, publish_hosts, require


WEB = Path(__file__).resolve().parent / "web"
STATIC = {"/": ("index.html", "text/html; charset=utf-8"),
          "/dashboard.css": ("dashboard.css", "text/css"),
          "/dashboard.js": ("dashboard.js", "text/javascript")}
CSP = ("default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; "
       "base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
MIB = 1024 * 1024


def unique_fields(pairs):
    values = dict(pairs)
    require(len(values) == len(pairs), 400, "Duplicate JSON field.")
    return values


def release_path(raw):
    path = unquote(raw)
    # A flat Debian source may include its literal ./ suite in index requests.
    path = re.sub(r"/\./(?=InRelease$|Packages$|by-hash/SHA256/)", "/", path, count=1)
    require(len(path) <= 512 and re.fullmatch(
        r"/releases/(?:[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,99}/)*[A-Za-z0-9][A-Za-z0-9._ -]{0,254}", path)
        and (Path(path).suffix in publish_hosts.TYPES or path.endswith(("/InRelease", "/Packages"))
             or re.search(r"/by-hash/SHA256/[a-f0-9]{64}$", path)) and not re.search("%2f", raw, re.I),
        404, "Unknown release path.")
    return path


def byte_range(value, size):
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", value)
    if match and size:
        left, right = match.groups()
        if left:
            start = int(left)
            end = min(int(right), size - 1) if right else size - 1
        else:
            start, end = max(0, size - int(right or 0)), size - 1
        if start <= end:
            return start, end
    raise Problem(416, "Unsatisfiable range.", **{"Content-Range": f"bytes */{size}"})


class Handler(BaseHTTPRequestHandler):
    server_version = "Capillary/3"
    sys_version = ""
    # HTTP/1.0 close avoids reusing connections with rejected request bodies.
    timeout = 30

    def log_message(self, *args):
        pass  # No paths, IP addresses, form data or credentials in application logs.

    def field(self, key):
        values = self.headers.get_all(key, [])
        require(len(values) <= 1, 400, "Ambiguous request header.")
        return values[0].strip() if values else None

    def authorize(self, token):
        auth = self.field("Authorization") or ""
        if not auth.isascii() or not secrets.compare_digest(auth, "Bearer " + token):
            raise Problem(401, "Invalid access token.", **{"WWW-Authenticate": "Bearer"})

    def begin(self, status, size, content_type, **fields):
        self.started = True
        self.send_response(status)
        self.send_header("Content-Security-Policy", CSP if self.path in STATIC else "default-src 'none'; sandbox")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", fields.pop("Cache-Control", "no-store"))
        if status not in (204, 304):
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Type", content_type)
        for name, value in fields.items():
            self.send_header(name, value)
        self.end_headers()

    def respond(self, status, data=None, **fields):
        body = json.dumps(data).encode() if data is not None else b""
        self.begin(status, len(body), "application/json", **fields)
        if self.command != "HEAD" and body:
            self.wfile.write(body)

    def length(self, maximum):
        value = self.field("Content-Length")
        require(value is not None, 411, "Content-Length required.")
        require(re.fullmatch("[0-9]{1,16}", value))
        require(0 < int(value) <= maximum, 413, "Body outside size limit.")
        return int(value)

    def payload(self):
        require((self.field("Content-Type") or "").split(";")[0].strip().lower() == "application/json",
                415, "Expected JSON.")
        length = self.length(65536)
        raw = self.rfile.read(length)
        require(len(raw) == length)
        try:
            data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_fields)
        except (ValueError, RecursionError):
            raise Problem(400, "Invalid JSON.") from None
        require(isinstance(data, dict))
        return data

    def put(self, db, path):
        self.authorize(self.server.publish)
        file = Path(path)
        # Metadata is deterministic for every supported extension. Refuse mismatches.
        require(self.field("Content-Type") == publish_hosts.TYPES[file.suffix]
                and self.field("Cache-Control") == publish_hosts.cache(file),
                415, "Expected Capillary release headers.")
        create, match = self.field("If-None-Match"), self.field("If-Match")
        require(create is not None or match is not None, 428, "Supply a write precondition.")
        require((create == "*" and match is None) or
                (create is None and re.fullmatch(r'"[a-f0-9]{64}"', match or "")),
                412, "Invalid write precondition.")
        managed_feed = self.server.cloud and file.suffix in (".xml", ".appinstaller")
        length = self.length(min(self.server.limit, store.FEED_LIMIT) if managed_feed else self.server.limit)
        digest = store.upload(db, self.server.root, path, self.rfile, length, match[1:-1] if match else None,
                              rollouts=self.server.rollouts, cloud=self.server.cloud)
        self.respond(204 if match else 201, ETag=f'"{digest}"')

    def get(self, db, path):
        publisher = self.field("Authorization") is not None
        if publisher:
            self.authorize(self.server.publish)
        cohort = self.field("X-Capillary-Cohort")
        if cohort is not None:
            require(re.fullmatch(r"(?:0|[1-9][0-9]?)", cohort), 400, "Expected a cohort from 0 to 99.")
            cohort = int(cohort)
        # APT can pin its index by digest across a feed change. The unversioned
        # fallback must select the same baseline or candidate as InRelease.
        alias = path.endswith("/Packages")
        if alias:
            release, _, _ = store.delivery(db, path.removesuffix("Packages") + "InRelease", publisher, cohort)
            index = db.execute("SELECT packages FROM apt_indexes WHERE release=?", (release,)).fetchone()
            require(index, 404, "Missing APT index.")
            path = path.removesuffix("Packages") + index[0]
        elif re.search(r"/by-hash/SHA256/[a-f0-9]{64}$", path):
            path = path.rsplit("/by-hash/", 1)[0] + "/" + path[-64:] + ".packages"
        digest, size, managed = store.delivery(db, path, publisher, cohort)
        etag = f'"{digest}"'
        file = Path(path)
        headers = {"ETag": etag, "Accept-Ranges": "bytes",
                   "Cache-Control": "private, no-store" if publisher else publish_hosts.cache(file)}
        if managed or alias:
            headers.update({"Cache-Control": "private, no-store", "Vary": "Authorization, X-Capillary-Cohort"})
        condition = self.field("If-None-Match")
        if condition and any(tag.strip().removeprefix("W/") in ("*", etag) for tag in condition.split(",")):
            return self.respond(304, **headers)
        status, start, length = 200, 0, size
        value = self.field("Range")
        if value is not None and self.field("If-Range") in (None, etag):
            start, end = byte_range(value, size)
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
            status, length = 206, end - start + 1
        with (self.server.root / "blobs" / digest).open("rb") as blob:
            require(os.fstat(blob.fileno()).st_size == size, 503, "Release storage unavailable.")
            self.begin(status, length, publish_hosts.TYPES.get(file.suffix, "text/plain"), **headers)
            if self.command == "HEAD":
                return
            blob.seek(start)
            remaining = length
            while remaining:
                chunk = blob.read(min(remaining, MIB))
                if not chunk:
                    raise OSError("Short read")
                self.wfile.write(chunk)
                remaining -= len(chunk)
        if not publisher:
            store.count_transfer(db, path, length, cloud=self.server.cloud)

    def route(self):
        path, method = self.path, self.command
        require(not self.headers.get_all("Transfer-Encoding") and not self.headers.get_all("Content-Encoding"),
                400, "Send an unencoded body with Content-Length.")
        if path in STATIC and method in ("GET", "HEAD"):
            name, content_type = STATIC[path]
            body = (WEB / name).read_bytes()
            self.begin(200, len(body), content_type)
            if method == "GET":
                self.wfile.write(body)
            return
        server = self.server
        with closing(store.connect(server.root)) as db:
            if path.startswith("/releases/"):
                name = release_path(path)
                if method == "PUT":
                    require(Path(name).suffix in publish_hosts.TYPES, 405, "Use Deploy to publish APT metadata.")
                    return self.put(db, name)
                if method in ("GET", "HEAD"):
                    return self.get(db, name)
                raise Problem(405, "Unsupported method.", Allow="GET, HEAD, PUT")
            if server.cloud and method == "POST" and path in ("/v1/deploy", "/v1/deploy/preflight"):
                self.authorize(server.publish)
                data = self.payload()
                if path.endswith("/preflight"):
                    return self.respond(200, deployments.preflight(db, data))
                return self.respond(200, deployments.publish(db, server.root, data))
            if path.startswith("/v1/admin/"):
                self.authorize(server.admin)
                if method == "GET" and path == "/v1/admin/overview":
                    return self.respond(200, store.overview(
                        db, server.crashes, server.licensing, config=server.config, adoption=server.adoption,
                        rollouts=server.rollouts, health=bool(server.health), rates=server.rates))
                if method == "POST":
                    if server.cloud and path == "/v1/admin/deploy/health":
                        return self.respond(200, deployments.health(db, self.payload(), server))
                    if server.cloud and path == "/v1/admin/deploy/rollout":
                        return self.respond(200, deployments.adjust(db, server.root, self.payload(), bool(server.health)))
                    if server.config and path == "/v1/admin/config":
                        store.configure(db, self.payload())
                        return self.respond(204)
                    if server.rollouts and path == "/v1/admin/rollout":
                        data = self.payload()
                        require(data.get("action") != "probe")
                        store.rollout(db, server.root, data, health=bool(server.health), cloud=server.cloud)
                        return self.respond(204)
                    if path == "/v1/admin/availability":
                        store.availability(db, self.payload())
                        return self.respond(204)
                    if server.licensing and path == "/v1/admin/issue":
                        return self.respond(201, store.issue(db, self.payload()))
                    if server.licensing and path == "/v1/admin/revoke":
                        store.revoke(db, self.payload())
                        return self.respond(204)
            if method == "POST" and server.cloud and path == "/v1/builds":
                self.authorize(server.publish)
                store.register_build(db, self.payload())
                return self.respond(200, {"registered": True})
            if method == "GET" and server.config and path.startswith("/v1/config/"):
                return self.respond(200, store.configuration(db, path[len("/v1/config/"):]))
            if method == "POST" and server.adoption and path == "/v1/adoption":
                store.report_version(db, self.payload())
                return self.respond(204)
            if method == "POST" and server.health and path == "/v1/health":
                self.authorize(server.health)
                data = self.payload()
                require("action" not in data)
                return self.respond(200, store.rollout(db, server.root, dict(data, action="probe")))
            if method == "POST" and server.crashes and path == "/v1/crashes":
                store.submit(db, self.payload(), cloud=server.cloud)
                return self.respond(204)
            if method == "POST" and server.licensing and re.fullmatch(
                    r"/v1/licenses/(activate|validate|deactivate)", path):
                return self.respond(200, store.device(db, path.rsplit("/", 1)[1], self.payload()))
        raise Problem(404, "Not found.")

    def dispatch(self):
        self.started = False
        try:
            self.route()
        except Problem as error:
            if not self.started:
                self.respond(error.status, {"error": error.message}, **error.headers)
        except (ConnectionError, socket.timeout):
            pass
        except (OSError, sqlite3.Error) as error:
            print("Storage error:", type(error).__name__, file=sys.stderr)
            if not self.started:
                self.respond(503, {"error": "Storage temporarily unavailable."})

    do_PUT = do_GET = do_HEAD = do_POST = dispatch


class Server(ThreadingHTTPServer):
    daemon_threads = False
    request_queue_size = 32

    def __init__(self, root, port, admin, publish, *, crashes=False, licensing=False, max_upload_mib=4096,
                 config=False, adoption=False, rollouts=False, health=None, cloud=False, pricing=None):
        if pricing and not cloud:
            raise ValueError("Use --pricing with --cloud.")
        self.cloud = cloud
        self.rates = meter.load(pricing) if cloud else None
        rollouts = rollouts or cloud
        self.health = health if rollouts else None
        tokens = [admin, publish] + ([self.health] if self.health is not None else [])
        if not all(re.fullmatch(r"[!-~]{32,512}", token or "") for token in tokens) or len(set(tokens)) != len(tokens):
            raise ValueError("Set distinct CAPILLARY_ADMIN_TOKEN, CAPILLARY_PUBLISH_TOKEN and optional "
                             "CAPILLARY_HEALTH_TOKEN (32 to 512 printable nonspace ASCII characters).")
        self.config, self.adoption, self.rollouts = config, adoption, rollouts
        if not 1 <= max_upload_mib <= 1048576:
            raise ValueError("Use --max-upload-mib between 1 and 1048576.")
        self.root, self.admin, self.publish = root, admin, publish
        self.crashes, self.licensing, self.limit = crashes, licensing, max_upload_mib * MIB
        store.initialize(root, cloud=cloud)
        self.pruned = store.now().date()
        self.slots = threading.BoundedSemaphore(32)
        super().__init__(("127.0.0.1", port), Handler)

    def service_actions(self):
        today = store.now().date()
        if self.pruned < today:
            try:
                with closing(store.connect(self.root)) as db:
                    store.prune(db)
                self.pruned = today
            except sqlite3.Error:
                print("Could not prune analytics.", file=sys.stderr)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        super().process_request(request, client_address)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], (ConnectionError, socket.timeout)):
            print("Request failed:", sys.exc_info()[0].__name__, file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__, prog="capillary server")
    parser.add_argument("--data-dir", type=Path, default=Path.home() / ".local/share/capillary/server",
                        help="private storage directory (default ~/.local/share/capillary/server)")
    parser.add_argument("--port", type=int, default=8787, help="loopback port (default 8787)")
    parser.add_argument("--max-upload-mib", type=int, default=4096, help="per-file limit (default 4096)")
    parser.add_argument("--cloud", action="store_true", help="manage all feeds, link remote builds and estimate usage")
    parser.add_argument("--pricing", type=Path, help="Cloud preview rates and free allowances (default server/pricing.json)")
    parser.add_argument("--crashes", action="store_true", help="accept opt-in crash summaries")
    parser.add_argument("--licensing", action="store_true", help="enable license and device endpoints")
    parser.add_argument("--config", action="store_true", help="publish per-app flags and remote settings")
    parser.add_argument("--adoption", action="store_true", help="accept opt-in version reports")
    parser.add_argument("--rollouts", action="store_true", help="manage staged feed delivery and optional health probes")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Use a port from 1 to 65535.")
    try:
        with Server(args.data_dir.expanduser(), args.port, os.getenv("CAPILLARY_ADMIN_TOKEN"),
                    os.getenv("CAPILLARY_PUBLISH_TOKEN"), crashes=args.crashes, licensing=args.licensing,
                    config=args.config, adoption=args.adoption, rollouts=args.rollouts, cloud=args.cloud, pricing=args.pricing,
                    health=os.getenv("CAPILLARY_HEALTH_TOKEN"), max_upload_mib=args.max_upload_mib) as server:
            print(f"Capillary Server 3 listening on http://127.0.0.1:{args.port}/", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except Problem as error:
        parser.error(error.message)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
