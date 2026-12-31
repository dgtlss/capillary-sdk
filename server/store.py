"""Capillary Server 3. One local database and immutable content-addressed files."""
from contextlib import closing, contextmanager
import datetime as dt
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import tempfile

import meter

# Share the command-line tools' wire formats, including their privacy allowlist.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import diagnostics
import publish_hosts

CAUSES = {
    "macos": diagnostics.MAC_CAUSES | set(diagnostics.SIGNALS.values()),
    "linux": set(diagnostics.SIGNALS.values()),
    "windows": set(diagnostics.WINDOWS_CAUSES.values()),
}
SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS files (
    path TEXT PRIMARY KEY, sha256 TEXT NOT NULL, size INTEGER NOT NULL,
    published TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS usage (
    month TEXT, metric TEXT, amount INTEGER NOT NULL, PRIMARY KEY (month, metric)
);
CREATE TABLE IF NOT EXISTS builds (
    workflowRun INTEGER PRIMARY KEY, app TEXT NOT NULL, version TEXT NOT NULL,
    channel TEXT NOT NULL, platform TEXT NOT NULL, sourceCommit TEXT NOT NULL,
    feed TEXT NOT NULL, sha256 TEXT NOT NULL, fingerprint TEXT NOT NULL, registered TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apt_indexes (
    release TEXT PRIMARY KEY, packages TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS traffic (
    day TEXT, path TEXT, requests INTEGER NOT NULL, bytes INTEGER NOT NULL,
    PRIMARY KEY (day, path)
);
CREATE TABLE IF NOT EXISTS crashes (
    received TEXT, app TEXT, platform TEXT, day TEXT, version TEXT, cause TEXT,
    reports INTEGER NOT NULL,
    PRIMARY KEY (received, app, platform, day, version, cause)
);
CREATE TABLE IF NOT EXISTS adoption (
    day TEXT, app TEXT, platform TEXT, channel TEXT, version TEXT, reports INTEGER NOT NULL,
    PRIMARY KEY (day, app, platform, channel, version)
);
CREATE TABLE IF NOT EXISTS settings (
    app TEXT PRIMARY KEY, revision INTEGER NOT NULL, flags TEXT NOT NULL, config TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rollouts (
    path TEXT PRIMARY KEY REFERENCES files(path), revision TEXT NOT NULL,
    baseline TEXT NOT NULL, baseline_size INTEGER NOT NULL, candidate TEXT,
    status TEXT NOT NULL, percent INTEGER NOT NULL DEFAULT 0,
    threshold INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0,
    sequence INTEGER NOT NULL DEFAULT 0, changed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS licenses (
    id INTEGER PRIMARY KEY, app TEXT NOT NULL, digest TEXT UNIQUE NOT NULL,
    seats INTEGER NOT NULL, created TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS devices (
    license INTEGER REFERENCES licenses(id), digest TEXT, PRIMARY KEY (license, digest)
);
"""


class Problem(Exception):
    def __init__(self, status, message, **headers):
        self.status, self.message, self.headers = status, message, headers


def require(condition, status=400, message="Invalid request."):
    if not condition:
        raise Problem(status, message)


def now():
    return dt.datetime.now(dt.timezone.utc)


def check_app(value):
    require(isinstance(value, str) and len(value) <= 180 and re.fullmatch(
        r"[a-zA-Z][a-zA-Z0-9-]*(?:\.[a-zA-Z][a-zA-Z0-9-]*)+", value))
    return value


def connect(root):
    db = sqlite3.connect(root / "server.sqlite3", timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA synchronous=FULL")
    return db


def initialize(root, *, cloud=False):
    if sqlite3.sqlite_version_info < (3, 24, 0):
        raise ValueError("Capillary Server requires SQLite 3.24 or later.")
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if os.name == "posix" and (root.stat().st_mode & 0o077 or root.stat().st_uid != os.getuid()):
        raise ValueError("Use a private data directory owned by the server user (mode 0700).")
    (root / "blobs").mkdir(mode=0o700, exist_ok=True)
    with closing(connect(root)) as db:
        db.executescript(SCHEMA)
        prune(db)
        if cloud:
            with db:
                db.execute("BEGIN IMMEDIATE")
                for row in db.execute("""SELECT path,sha256,size FROM files
                        WHERE (path GLOB '*.xml' OR path GLOB '*.appinstaller' OR path GLOB '*/InRelease')
                        AND path NOT IN (SELECT path FROM rollouts)"""):
                    verify_feed(root, row["sha256"], row["size"])
                    enroll(db, *row)


def prune(db):
    oldest = (now().date() - dt.timedelta(days=29)).isoformat()
    with db:
        db.execute("DELETE FROM usage WHERE month < ?", (now().date().isoformat()[:7],))
        db.execute("DELETE FROM traffic WHERE day < ?", (oldest,))
        db.execute("DELETE FROM adoption WHERE day < ?", (oldest,))
        db.execute("DELETE FROM crashes WHERE received < ?", (oldest,))


@contextmanager
def write(db):
    # Deploy commits all three feed pointers and their build registrations together.
    if db.in_transaction:
        yield
    else:
        with db:
            db.execute("BEGIN IMMEDIATE")
            yield


def upload(db, root, path, stream, length, expected, *, rollouts=False, cloud=False):
    # No writer lock while a publisher is streaming a potentially large package.
    checksum = hashlib.sha256()
    folder = root / "blobs"
    with tempfile.TemporaryDirectory(dir=folder) as work:
        staged = Path(work) / "upload"
        with staged.open("wb") as output:
            remaining = length
            while remaining:
                chunk = stream.read(min(1024 * 1024, remaining))
                require(chunk, 400, "Incomplete upload.")
                output.write(chunk)
                checksum.update(chunk)
                remaining -= len(chunk)
            output.flush()
            os.fsync(output.fileno())
        digest = checksum.hexdigest()
        with write(db):
            current = db.execute("SELECT sha256,size FROM files WHERE path=?", (path,)).fetchone()
            require(expected == (current[0] if current else None), 412, "Publication changed.")
            feed = path.endswith((".xml", ".appinstaller", "/InRelease"))
            if cloud:
                require(feed or expected in (None, digest), 409, "Use a new versioned download URL.")
                require(not feed or length <= FEED_LIMIT, 413, "Managed feeds must fit in 1 MiB.")
            if expected and expected != digest and feed:
                policy = db.execute("SELECT * FROM rollouts WHERE path=?", (path,)).fetchone()
                require(not cloud or policy, 409, "Missing managed feed baseline.")
                if policy:
                    require(rollouts, 409, "Rollout controls are disabled.")
                    require(policy["status"] != "active" or policy["percent"] == 100,
                            409, "Finish or roll back the previous rollout first.")
                    require(length <= FEED_LIMIT, 413, "Managed feeds must fit in 1 MiB.")
                    verify_feed(root, *current)
                    db.execute("""UPDATE rollouts SET revision=?,baseline=?,baseline_size=?,candidate=?,
                                  status='active',percent=0,threshold=0,failures=0,sequence=0,changed=?
                                  WHERE path=?""",
                               (secrets.token_hex(16), *current, digest, now().isoformat(), path))
            # A crash may leave an unreferenced blob, never a partially published file.
            destination = folder / digest
            if not destination.exists():
                staged.replace(destination)
            elif destination.stat().st_size != length:
                raise Problem(503, "Stored file size mismatch.")
            if os.name == "posix":
                directory = os.open(folder, os.O_RDONLY)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)
            db.execute("""INSERT INTO files(path,sha256,size,published) VALUES(?,?,?,?)
                          ON CONFLICT(path) DO UPDATE SET sha256=excluded.sha256,
                          size=excluded.size, published=excluded.published""",
                       (path, digest, length, now().isoformat(timespec="seconds")))
            if cloud and feed and current is None:
                enroll(db, path, digest, length)
    return digest


def count_transfer(db, path, size, *, cloud=False):
    day = now().date().isoformat()
    with db:
        db.execute("""INSERT INTO traffic VALUES(?,?,1,?)
                      ON CONFLICT(day,path) DO UPDATE SET requests=requests+1, bytes=bytes+excluded.bytes""",
                   (day, path, size))
        if cloud:
            meter.record(db, day, requests=1, bytes=size)


def submit(db, data, *, cloud=False):
    require(data.keys() == {"appId", "platform", "crashes"})
    app, platform, events = check_app(data["appId"]), data["platform"], data["crashes"]
    require(isinstance(platform, str) and platform in CAUSES)
    require(isinstance(events, list) and 1 <= len(events) <= 100)
    received = now().date().isoformat()
    entries = []
    for event in events:
        require(isinstance(event, dict) and {"date", "cause"} <= event.keys() <= {"date", "cause", "version"})
        day, cause = event["date"], event["cause"]
        require(isinstance(day, str) and isinstance(cause, str))
        require(cause == "unknown" or cause in CAUSES[platform])
        try:
            require(diagnostics.record(day, cause, event.get("version")) == event)
        except ValueError:
            raise Problem(400, "Invalid crash date.") from None
        entries.append((received, app, platform, day, event.get("version", ""), cause))
    with db:
        db.executemany("""INSERT INTO crashes VALUES(?,?,?,?,?,?,1)
                          ON CONFLICT(received,app,platform,day,version,cause)
                          DO UPDATE SET reports=reports+1""", entries)
        if cloud:
            meter.record(db, received, crashes=len(entries))


def issue(db, data):
    require(data.keys() == {"appId", "seats"})
    app, seats = check_app(data["appId"]), data["seats"]
    require(type(seats) is int and 1 <= seats <= 1000)
    key = "cap2_" + secrets.token_urlsafe(32)
    digest = hashlib.sha256(key.encode()).hexdigest()
    with db:
        row = db.execute("INSERT INTO licenses(app,digest,seats,created) VALUES(?,?,?,date('now'))",
                         (app, digest, seats))
    return {"id": row.lastrowid, "key": key}


def revoke(db, data):
    require(data.keys() == {"id"} and type(data["id"]) is int and 0 < data["id"] < 2**63)
    with db:
        row = db.execute("UPDATE licenses SET revoked=1 WHERE id=?", (data["id"],))
        require(row.rowcount, 404, "No such license.")
        db.execute("DELETE FROM devices WHERE license=?", (data["id"],))


def device(db, action, data):
    require(data.keys() == {"appId", "key", "deviceId"})
    app, key, ident = check_app(data["appId"]), data["key"], data["deviceId"]
    require(isinstance(key, str) and re.fullmatch(r"cap2_[A-Za-z0-9_-]{43}", key))
    require(isinstance(ident, str) and re.fullmatch(r"[A-Za-z0-9_-]{16,128}", ident))
    digest = hashlib.sha256(key.encode()).hexdigest()
    scoped = hashlib.sha256((key + ":" + ident).encode()).hexdigest()
    with db:
        # Serialize seat checks, allocation and revocation in the same transaction.
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT id,seats FROM licenses WHERE digest=? AND app=? AND revoked=0",
                         (digest, app)).fetchone()
        require(row, 403, "Invalid or revoked license.")
        license_id, limit = row
        pair = (license_id, scoped)
        if action == "deactivate":
            db.execute("DELETE FROM devices WHERE license=? AND digest=?", pair)
            return {"active": False}
        if not db.execute("SELECT 1 FROM devices WHERE license=? AND digest=?", pair).fetchone():
            require(action == "activate", 403, "Device is not active.")
            used = db.execute("SELECT count(*) FROM devices WHERE license=?", (license_id,)).fetchone()[0]
            require(used < limit, 409, "Device limit reached.")
            db.execute("INSERT INTO devices VALUES(?,?)", pair)
    return {"active": True}


def availability(db, data):
    require(data.keys() == {"path", "sha256", "paused"} and type(data["paused"]) is bool
            and isinstance(data["path"], str) and data["path"].isascii()
            and isinstance(data["sha256"], str) and data["sha256"].isascii())
    with db:
        changed = db.execute("UPDATE files SET paused=? WHERE path=? AND sha256=?",
                             (data["paused"], data["path"], data["sha256"]))
        require(changed.rowcount, 409, "File changed. Refresh the dashboard.")


def overview(db, crashes, licensing, *, config=False, adoption=False, rollouts=False, health=False, rates=None):
    def rows(sql):
        return [dict(row) for row in db.execute(sql)]

    with db:
        db.execute("BEGIN")
        files = rows("""SELECT files.*, coalesce(sum(requests),0) AS requests,
                        coalesce(sum(bytes),0) AS bytes,
                        CASE WHEN r.status='active' THEN r.percent END AS percent
                        FROM files LEFT JOIN traffic ON files.path=traffic.path AND day>=date('now','-13 days')
                        LEFT JOIN rollouts r ON files.path=r.path
                        GROUP BY files.path ORDER BY published DESC, files.path""")
        days = rows("""SELECT day, sum(bytes) AS bytes,
                       sum(CASE WHEN path LIKE '%.xml' OR path LIKE '%.appinstaller' OR path LIKE '%/InRelease'
                           THEN requests ELSE 0 END) AS feeds, sum(requests) AS requests
                       FROM traffic WHERE day>=date('now','-13 days') GROUP BY day ORDER BY day""")
        reports = rows("""SELECT app,platform,day,version,cause,sum(reports) AS reports
                          FROM crashes WHERE received>=date('now','-29 days')
                          GROUP BY app,platform,day,version,cause ORDER BY day DESC,reports DESC
                          LIMIT 100""") if crashes else None
        licenses = rows("""SELECT id,app,seats,created,revoked,count(devices.digest) AS used
                           FROM licenses LEFT JOIN devices ON id=license
                           GROUP BY id ORDER BY id DESC""") if licensing else None
        settings = [document(row) for row in db.execute("SELECT * FROM settings ORDER BY app")] if config else None
        versions = rows("""SELECT app,platform,channel,version,sum(reports) AS reports,max(day) AS latest
                           FROM adoption WHERE day>=date('now','-29 days')
                           GROUP BY app,platform,channel,version ORDER BY reports DESC,app,platform,channel,version
                           LIMIT 500""") if adoption else None
        feeds = rows("""SELECT files.path,files.sha256,files.paused,r.revision,r.status,r.baseline,r.candidate,
                        r.percent,r.threshold,r.failures,r.sequence,r.changed FROM files
                        LEFT JOIN rollouts r ON files.path=r.path
                        WHERE files.path GLOB '*.xml' OR files.path GLOB '*.appinstaller' OR files.path GLOB '*/InRelease'
                        ORDER BY files.path""") if rollouts else None
        diagnostics = rows("""SELECT app,platform,version,cause,sum(reports) AS reports,
                              min(received) AS firstSeen,max(received) AS lastSeen,
                              sum(CASE WHEN received>=date('now','-6 days') THEN reports ELSE 0 END) AS recent,
                              sum(CASE WHEN received BETWEEN date('now','-13 days') AND date('now','-7 days')
                                  THEN reports ELSE 0 END) AS previous
                              FROM crashes WHERE received>=date('now','-29 days')
                              GROUP BY app,platform,version,cause
                              ORDER BY recent DESC,reports DESC,lastSeen DESC LIMIT 100""") if crashes else None
        builds = rows("""SELECT b.app,b.platform,b.channel,b.version,b.workflowRun,b.sourceCommit,
                         b.feed,b.sha256,b.registered, f.sha256=b.sha256 AS currentFeed
                         FROM builds b LEFT JOIN files f ON b.feed=f.path
                         ORDER BY registered DESC LIMIT 100""") if rates else None
        today = now().date().isoformat()
        usage = meter.preview(db, today[:7], rates) if rates else None
        return dict(today=today, files=files, days=days, crashes=reports, licenses=licenses,
                    diagnostics=diagnostics, builds=builds, usage=usage,
                    settings=settings, adoption=versions, rollouts=feeds, health=health)


def report_version(db, data):
    require(data.keys() == {"appId", "version", "platform", "channel"})
    app, version = check_app(data["appId"]), data["version"]
    require(isinstance(version, str) and re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,6}){2,3}", version))
    require(isinstance(data["platform"], str) and data["platform"] in CAUSES)
    require(data["channel"] in ("stable", "beta", "nightly"))
    with db:
        db.execute("""INSERT INTO adoption VALUES(date('now'),?,?,?,?,1)
                      ON CONFLICT(day,app,platform,channel,version) DO UPDATE SET reports=reports+1""",
                   (app, data["platform"], data["channel"], version))


def document(row):
    return dict(appId=row["app"], revision=row["revision"],
                flags=json.loads(row["flags"]), config=json.loads(row["config"]))


def configuration(db, app):
    row = db.execute("SELECT * FROM settings WHERE app=?", (check_app(app),)).fetchone()
    require(row, 404, "No configuration for this app.")
    return document(row)


def configure(db, data):
    require(data.keys() == {"appId", "revision", "flags", "config"})
    app, revision = check_app(data["appId"]), data["revision"]
    require(type(revision) is int and 0 <= revision < 2**53 - 1)
    for field in ("flags", "config"):
        values = data[field]
        require(isinstance(values, dict) and len(values) <= 100, 400, "Use an object with up to 100 entries.")
        for name, value in values.items():
            require(re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", name)
                    and name not in ("constructor", "prototype"), 400, "Invalid setting name.")
            if isinstance(value, bool):
                continue
            require(field == "config", 400, "Flags must be true or false.")
            require((type(value) is int and abs(value) < 2**53) or
                    (type(value) is float and math.isfinite(value) and abs(value) < 2**53) or
                    (isinstance(value, str) and len(value) <= 1024 and not re.search(r"[\ud800-\udfff]", value)),
                    400, "Use short strings, booleans or finite numbers.")
    flags, config = json.dumps(data["flags"]), json.dumps(data["config"])
    require(len(flags) + len(config) <= 32768, 413, "Settings exceed 32 KiB.")
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT revision FROM settings WHERE app=?", (app,)).fetchone()
        require(revision == (row[0] if row else 0), 409, "Settings changed. Refresh before editing.")
        db.execute("""INSERT INTO settings VALUES(?,?,?,?) ON CONFLICT(app) DO UPDATE SET
                      revision=excluded.revision,flags=excluded.flags,config=excluded.config""",
                   (app, revision + 1, flags, config))


FEED_LIMIT = 1024 * 1024


def verify_feed(root, digest, size):
    require(size <= FEED_LIMIT, 413, "Managed feeds must fit in 1 MiB.")
    with (root / "blobs" / digest).open("rb") as feed:
        content = feed.read(size + 1)
    require(len(content) == size and hashlib.sha256(content).hexdigest() == digest,
            503, "Stored baseline failed verification.")


def delivery(db, path, publisher, cohort):
    # Select both versions in one snapshot, including for HEAD, ranges and conditional requests.
    row = db.execute("""SELECT f.*,r.status,r.percent,r.baseline,r.baseline_size
                        FROM files f LEFT JOIN rollouts r ON f.path=r.path WHERE f.path=?""", (path,)).fetchone()
    require(row and (publisher or not row["paused"]), 404, "Release not found.")
    managed = row["status"] is not None
    if not publisher and row["status"] == "active" and row["percent"] < 100:
        if cohort is None or cohort >= row["percent"]:
            return row["baseline"], row["baseline_size"], managed
    return row["sha256"], row["size"], managed


def restore(db, root, row, status):
    verify_feed(root, row["baseline"], row["baseline_size"])
    changed = now().isoformat(timespec="seconds")
    restored = db.execute("""UPDATE files SET sha256=?,size=?,published=? WHERE path=? AND sha256=?""",
                          (row["baseline"], row["baseline_size"], changed, row["path"], row["candidate"]))
    require(restored.rowcount, 409, "Feed changed.")
    db.execute("UPDATE rollouts SET status=?,percent=0,revision=?,changed=? WHERE path=?",
               (status, secrets.token_hex(16), changed, row["path"]))


def enroll(db, path, digest, size):
    db.execute("""INSERT INTO rollouts(path,revision,baseline,baseline_size,status,changed)
                  VALUES(?,?,?,?,'ready',?)""", (path, secrets.token_hex(16), digest, size, now().isoformat()))


def rollout(db, root, data, *, health=False, cloud=False):
    require({"path", "sha256", "revision", "action"} <= data.keys())
    path, action = data["path"], data["action"]
    require(isinstance(path, str) and path.isascii() and path.endswith((".xml", ".appinstaller", "/InRelease")))
    required = {"path", "sha256", "revision", "action"}
    require(action in ("enroll", "set", "rollback", "remove", "probe"))
    if action == "set":
        required.update(("percent", "threshold"))
        percent, threshold = data.get("percent"), data.get("threshold")
        require(type(percent) is int and 0 <= percent <= 100)
        require(type(threshold) is int and (threshold == 0 or (3 <= threshold <= 100 and percent > 0)))
        require(not threshold or health, 409, "Configure the health monitor token first.")
    if action == "probe":
        required.update(("sequence", "healthy"))
        require(type(data.get("sequence")) is int and type(data.get("healthy")) is bool)
    require(data.keys() == required)
    with write(db):
        file = db.execute("SELECT * FROM files WHERE path=?", (path,)).fetchone()
        row = db.execute("SELECT * FROM rollouts WHERE path=?", (path,)).fetchone()
        require(file and file["sha256"] == data["sha256"]
                and (row["revision"] if row else None) == data["revision"],
                409, "Feed changed. Refresh before continuing.")
        revision, changed = secrets.token_hex(16), now().isoformat()
        if action == "enroll":
            require(not row, 409, "Already enrolled.")
            verify_feed(root, file["sha256"], file["size"])
            enroll(db, path, file["sha256"], file["size"])
            return
        require(row, 409, "Feed is not enrolled.")
        if action == "remove":
            require(not cloud, 409, "Cloud feeds must stay enrolled.")
            require(row["status"] != "active" or row["percent"] == 100,
                    409, "Finish or roll back the rollout before removing controls.")
            db.execute("DELETE FROM rollouts WHERE path=?", (path,))
            return
        require(row["status"] == "active" and file["sha256"] == row["candidate"], 409, "No staged feed.")
        if action == "rollback":
            restore(db, root, row, "rolledBack")
        elif action == "set":
            db.execute("""UPDATE rollouts SET revision=?,percent=?,threshold=?,failures=0,sequence=0,changed=?
                          WHERE path=?""", (revision, percent, threshold, changed, path))
        else:
            require(row["threshold"] and not file["paused"] and data["sequence"] == row["sequence"] + 1,
                    409, "Monitor inactive or unexpected probe sequence.")
            failures = 0 if data["healthy"] else row["failures"] + 1
            db.execute("UPDATE rollouts SET failures=?,sequence=sequence+1 WHERE path=?", (failures, path))
            rolled_back = failures >= row["threshold"]
            if rolled_back:
                restore(db, root, row, "autoRolledBack")
            return dict(rolledBack=rolled_back, failures=failures, sequence=data["sequence"])


def register_build(db, data, *, deploy=False):
    """Link one publisher-reported remote run to the current hosted file set."""
    require(data.keys() == {"appId", "version", "platform", "channel", "directory",
                             "sourceCommit", "workflowRun", "sha256"})
    app, version, platform = check_app(data["appId"]), data["version"], data["platform"]
    channel, directory = data["channel"], data["directory"]
    run, commit, hashes = data["workflowRun"], data["sourceCommit"], data["sha256"]
    require(type(run) is int and 0 < run < 2**53)
    require(isinstance(commit, str) and re.fullmatch("[a-f0-9]{40}", commit))
    require((platform in ("macos", "windows") or (deploy and platform == "linux"))
            and channel in ("stable", "beta", "nightly"))
    require(isinstance(version, str) and re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,6}){2}", version))
    require(isinstance(directory, str) and re.fullmatch(
        r"/releases(?:/[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,99})*", directory))
    require(channel == "stable" or directory.endswith("/" + channel))
    require(isinstance(hashes, dict) and all(
        re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._ -]{0,254}", name)
        and isinstance(value, str) and re.fullmatch("[a-f0-9]{64}", value)
        for name, value in hashes.items()))
    if platform == "linux":
        feed = "InRelease"
        indexes = [name for name in hashes if name == hashes[name] + ".packages"]
        require(len(indexes) == 1)
        required = {app.lower() + "_" + version + "_amd64.deb", indexes[0], feed}
    else:
        mac = platform == "macos"
        feed = app + (".xml" if mac else ".appinstaller")
        archives = [name for name in hashes if name.endswith(".zip")]
        require(len(archives) == 1)
        base = archives[0][:-4]
        require(base.endswith("-" + version + ("-macos-arm64" if mac else "-windows-x64")))
        required = {base + ".zip", base + (".dmg" if mac else ".msix"), feed}
        if mac:
            required.update(name for name in hashes if re.fullmatch(
                re.escape(base) + r"-from-[0-9]+\.[0-9]+\.[0-9]+\.delta", name))
    require(hashes.keys() == required)
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    with write(db):
        existing = db.execute("SELECT fingerprint FROM builds WHERE workflowRun=?", (run,)).fetchone()
        if existing:
            require(existing[0] == fingerprint, 409, "Run already registered with different metadata.")
            return
        for name, digest in hashes.items():
            row = db.execute("SELECT sha256,paused FROM files WHERE path=?", (directory + "/" + name,)).fetchone()
            require(row and row[0] == digest and not (deploy and row["paused"]), 409,
                    "Hosted files must match the published receipt.")
        if platform == "linux":
            db.execute("INSERT OR IGNORE INTO apt_indexes VALUES(?,?)", (hashes[feed], indexes[0]))
            stored = db.execute("SELECT packages FROM apt_indexes WHERE release=?", (hashes[feed],)).fetchone()
            require(stored[0] == indexes[0], 409, "Conflicting APT package index.")
        stamp = now().isoformat()
        db.execute("INSERT INTO builds VALUES(?,?,?,?,?,?,?,?,?,?)",
                   (run, app, version, channel, platform, commit, directory + "/" + feed,
                    hashes[feed], fingerprint, stamp))
        meter.record(db, stamp, builds=1)
