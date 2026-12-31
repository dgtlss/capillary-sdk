"""Opt-in CLI clients for reviewed, named endpoints."""
from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
import uuid
from urllib.parse import urlsplit

SOURCE = Path(__file__).resolve().parents[1] / "netkit"
CONFIG = "network.json"
ACTIONS = {
    "stream": "stream an HTTP GET to stdout",
    "socket": "receive WebSocket messages as JSON lines",
    "oauth": "authorize a single GET with OAuth device flow",
    "sync": "refresh a private snapshot on a bounded schedule",
}


def commands(commands):
    network = commands.add_parser("network", help="use named, trusted network endpoints")
    actions = network.add_subparsers(dest="network_command", required=True)
    jobs = actions.add_parser("jobs", help="manage an opt-in persistent network queue")
    operations = jobs.add_subparsers(dest="operation", required=True)
    for name, description in {
        "enqueue": "queue a stream, receive-only socket or snapshot",
        "run": "run a bounded number of due attempts, one at a time",
        "list": "list queued and completed jobs",
        "status": "show progress and next due time",
        "result": "write the last complete result to stdout",
        "cancel": "stop further attempts and discard any in-flight transfer",
        "forget": "remove a terminal job and its result",
        "helper": "build a local desktop process helper for one endpoint",
    }.items():
        parser = operations.add_parser(name, help=description)
        if name in ("enqueue", "helper"):
            parser.add_argument("endpoint")
        elif name not in ("run", "list"):
            parser.add_argument("id")
        if name == "enqueue":
            parser.add_argument("--delay", type=int, default=0, help="seconds before first attempt (0–86400)")
            parser.add_argument("--retries", type=int, default=0, help="extra attempts per run (0–5)")
            parser.add_argument("--messages", type=int, help="socket messages to receive (1–256)")
            parser.add_argument("--runs", type=int, help="successful syncs requested (1–1440)")
            parser.add_argument("--interval", type=int, help="seconds between syncs (1–3600)")
        if name == "helper":
            parser.add_argument("--app", action="store_true", help="bundle a local macOS or Windows development app")
        if name == "run":
            parser.add_argument("--limit", type=int, default=16, help="maximum attempts (1–1440)")
            parser.add_argument("--wait", type=int, default=0, help="poll for due work for up to N seconds (0–86400)")
            parser.add_argument("--desktop", metavar="ENDPOINT", help="accept requests from this endpoint's helper")
        if name in ("enqueue", "run", "helper"):
            parser.add_argument("--allow-loopback", action="store_true", help="permit plain 127.0.0.1 fixtures")
        parser.add_argument("--directory", type=Path, required=True, help="dedicated private queue directory")
        parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
        parser.set_defaults(network_action=jobs_action)
    for name, help_text in {"init": "create an empty network.json",
                            "inspect": "list endpoint names and limits offline", **ACTIONS}.items():
        parser = actions.add_parser(name, help=help_text)
        if name in ACTIONS:
            parser.add_argument("endpoint")
            parser.add_argument("--allow-loopback", action="store_true",
                                help="permit literal 127.0.0.1 fixture URLs without TLS")
        else:
            parser.add_argument("--json", action="store_true")
        if name == "socket":
            parser.add_argument("--send", action="store_true", help="send stdin as one UTF-8 message")
            parser.add_argument("--messages", type=int, default=1, help="number to receive (1–256)")
        if name == "sync":
            parser.add_argument("--directory", type=Path, required=True, help="private snapshot directory")
            parser.add_argument("--runs", type=int, default=1, help="number of attempts (1–1440)")
            parser.add_argument("--interval", type=int, default=60, help="seconds between attempts (1–3600)")
        parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
        parser.set_defaults(network_action=execute)


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate key in network.json.")
    return result


def _number(value, low, high, name):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"Use an integer from {low} to {high} for {name}.")
    return value


def _matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value)


def _url(value, socket=False):
    # Use the same unambiguous ASCII subset for Python inspection and Go requests.
    if not _matches(r"[a-z]+://[a-z0-9.-]+(?::[0-9]{1,5})?(?:/[a-zA-Z0-9._~/-]*)?", value) or len(value) > 2048:
        raise ValueError("Expected an exact URL without credentials, query or fragment.")
    parsed = urlsplit(value)
    host = parsed.hostname
    scheme = "ws" if socket else "http"
    local = parsed.scheme == scheme and host == "127.0.0.1" and parsed.port is not None
    if ((not local and parsed.scheme != scheme + "s") or parsed.port == 0 or len(host) > 253
            or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part)
                       for part in host.split("."))
            or set(parsed.path.split("/")) & {".", ".."}):
        raise ValueError("Use an exact HTTPS or WSS URL, or a 127.0.0.1 fixture with an explicit port.")
    return local


def _load(project):
    import cli

    cli.config_for(project)
    path = cli.local(project, CONFIG)
    if not path.exists():
        return None
    if not path.is_file():
        raise cli.Problem("Expected a regular network.json file.")
    with path.open("rb") as file:
        content = file.read(65537)
    if len(content) > 65536:
        raise cli.Problem("Keep network.json within 64 KiB.")
    try:
        config = json.loads(content.decode("utf-8"), object_pairs_hook=_unique)
    except (UnicodeError, RecursionError, json.JSONDecodeError):
        raise cli.Problem("Expected UTF-8 JSON in network.json.") from None
    if (not isinstance(config, dict) or config.keys() != {"endpoints"}
            or not isinstance(config["endpoints"], dict) or len(config["endpoints"]) > 64):
        raise cli.Problem("Expected an endpoints object with up to 64 entries in network.json.")
    endpoints = config["endpoints"]
    for name, item in endpoints.items():
        if (not _matches(r"[a-z][a-z0-9_-]{0,47}", name) or not isinstance(item, dict)
                or item.get("kind") not in tuple(ACTIONS)):
            raise cli.Problem("Use lowercase endpoint names and kind stream, socket, oauth or sync.")
        oauth = item["kind"] == "oauth"
        fields = {"kind", "url", "timeoutSeconds", "maxBytes"}
        if oauth:
            fields |= {"clientID", "deviceURL", "tokenURL", "verificationURL", "scopes"}
        if item.keys() - fields:
            raise cli.Problem("Unexpected endpoint settings in network.json.")
        local = _url(item.get("url"), item["kind"] == "socket")
        if oauth:
            if (not _matches(r"[a-zA-Z0-9._~-]{1,256}", item.get("clientID"))
                    or not isinstance(item.get("scopes"), list) or len(item["scopes"]) > 32
                    or not all(_matches(r"[\x21\x23-\x5b\x5d-\x7e]{1,256}", scope) for scope in item["scopes"])):
                raise cli.Problem("Expected a public clientID and a scopes array.")
            if any(_url(item.get(key)) != local for key in ("deviceURL", "tokenURL", "verificationURL")):
                raise cli.Problem("Do not mix fixture and secure OAuth URLs.")
        item["loopback"] = local
        _number(item.setdefault("timeoutSeconds", 120 if oauth else 15), 1, 600 if oauth else 120, "timeoutSeconds")
        _number(item.setdefault("maxBytes", 1048576), 1, 16 << 20, "maxBytes")
    return endpoints


def report(project):
    entries = _load(Path(project).resolve())
    if entries is None:
        return {"configured": False}
    return {"configured": True, "endpoints": {
        name: {key: item[key] for key in ("kind", "maxBytes", "timeoutSeconds", "loopback")}
        for name, item in sorted(entries.items())}}


def _private(directory, project):
    import cli

    if (not directory.is_absolute() or cli.linked(directory) or not directory.is_dir()
            or directory.resolve().is_relative_to(project)):
        raise cli.Problem("Use an existing, absolute private directory outside the project.")
    directory = directory.resolve()
    if os.name != "nt" and (directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o077):
        raise cli.Problem("Use a private directory owned by you with mode 0700.")
    return directory


def _build(binary, *options):
    import cli

    if not shutil.which("go"):
        raise cli.Problem("Install Go 1.26 or newer to run network clients.")
    cli.run("go", "build", "-mod=readonly", "-buildvcs=false", "-trimpath", "-o", binary, *options,
            cwd=SOURCE, env=dict(os.environ, GOWORK="off", CGO_ENABLED="0"))


def _job(args, project):
    import cli

    entry = (_load(project) or {}).get(args.endpoint)
    if not entry or entry["kind"] != args.network_command:
        raise cli.Problem("Declare a matching named endpoint in network.json first.")
    if entry["loopback"] and not args.allow_loopback:
        raise cli.Problem("Local fixtures require --allow-loopback.")
    timeout = entry["timeoutSeconds"]
    if entry["kind"] == "socket":
        entry.update(send=args.send, messages=_number(args.messages, 1, 256, "--messages"))
    if entry["kind"] == "sync":
        directory = _private(args.directory, project)
        runs = _number(args.runs, 1, 1440, "--runs")
        interval = _number(args.interval, 1, 3600, "--interval")
        timeout = runs * timeout + (runs - 1) * interval
        if timeout > 86400:
            raise cli.Problem("Keep the maximum sync duration within one day.")
        target = cli.local(directory, f"capillary-{args.endpoint}.snapshot")
        if target.exists() and not target.is_file():
            raise cli.Problem("Expected a regular snapshot file.")
        entry.update(target=str(target), runs=runs, interval=interval)
    return entry, timeout


def execute(args):
    import cli

    project = args.project.resolve()
    action = args.network_command
    if action in ("init", "inspect"):
        if action == "init":
            cli.config_for(project)
            with cli.local(project, CONFIG).open("x", encoding="utf-8") as file:
                file.write('{"endpoints": {}}\n')
        result = report(project)
        if args.json:
            print(json.dumps(result, indent=2))
        elif not result["configured"]:
            print("No network.json. Run capillary network init.")
        else:
            print("network.json")
            for name, item in result["endpoints"].items():
                print(f"{name}  {item['kind']}  {item['maxBytes']} bytes  {item['timeoutSeconds']}s")
        return

    entry, timeout = _job(args, project)
    with tempfile.TemporaryDirectory() as temp:
        binary = Path(temp) / ("capillary-network.exe" if os.name == "nt" else "capillary-network")
        _build(binary, ".")
        job = Path(temp) / "job.json"
        job.write_text(json.dumps(entry), encoding="utf-8")
        # A supervisor may stop just the CLI. Interrupt subprocess.run so it
        # tears down its worker too, even in the middle of a long sync schedule.
        previous = signal.signal(signal.SIGTERM, signal.default_int_handler)
        try:
            return subprocess.run([binary, job], timeout=timeout + 2,
                                  stdin=None if entry.get("send") else subprocess.DEVNULL).returncode
        except subprocess.TimeoutExpired:
            raise cli.Problem("Network operation timed out.") from None
        finally:
            signal.signal(signal.SIGTERM, previous)


def jobs_action(args):
    import cli

    project = args.project.resolve()
    config = cli.config_for(project)
    directory = _private(args.directory, project)
    if cli.SYSTEM in ("macos", "windows"):
        base = (Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local"))
                if cli.SYSTEM == "windows" else Path.home() / "Library/Application Support")
        files = (base / config["id"] / "Files").resolve()
        # samefile also catches alternate casing on a case-insensitive volume.
        if files.exists() and any(files.samefile(path) for path in (directory, *directory.parents)):
            raise ValueError("Keep the queue outside the desktop file service.")
    try:
        with contextlib.closing(_open_queue(directory, project, config["id"])) as db:
            if args.operation == "run":
                with _scheduler_lock(directory):
                    _schedule(args, project, config, directory, db)
                return
            if args.operation == "helper":
                entry = _desktop_entry(config, _load(project), args.endpoint, args.allow_loopback)
                return _helper(directory, project, args, entry)
            if args.operation == "enqueue":
                entry = _endpoint(_load(project), args.endpoint, args.allow_loopback)
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    job = _enqueue(db, args.endpoint, entry, args)
                print(json.dumps(_status(job)))
            elif args.operation == "list":
                print(json.dumps([_status(job) for job in db.execute("SELECT * FROM jobs ORDER BY rowid")]))
            else:
                _manage(db, directory, args)
    except sqlite3.Error as error:
        raise cli.Problem(f"Cannot use the jobs database: {error}") from None


TERMINAL = ("succeeded", "failed", "cancelled")


def _file(directory, name):
    import cli

    path = cli.local(directory, name)
    try:
        info = path.lstat()
    except FileNotFoundError:
        return path
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise cli.Problem("Expected a private regular queue file.")
    return path


def _open_queue(directory, project, app_id):
    # This private store is never exposed as a renderer filesystem or as the
    # app's SQLite service. Only the separate helper's request slot is input.
    for suffix in ("-journal", "-wal", "-shm"):
        _file(directory, "jobs.sqlite" + suffix)
    db = sqlite3.connect(_file(directory, "jobs.sqlite"))
    db.row_factory = sqlite3.Row
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS owner (project TEXT, app TEXT)")
            owner = db.execute("SELECT * FROM owner").fetchone()
            if owner is None:
                db.execute("INSERT INTO owner VALUES (?, ?)", (str(project), app_id))
            elif tuple(owner) != (str(project), app_id):
                raise ValueError("Use a separate queue directory for each project and app ID.")
            db.execute("""CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY, endpoint TEXT, kind TEXT, fingerprint TEXT,
                desktop INTEGER, state TEXT, due REAL, attempts INTEGER DEFAULT 0,
                retries INTEGER, failures INTEGER DEFAULT 0, messages INTEGER, runs INTEGER,
                interval INTEGER, completed INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0,
                result INTEGER, etag TEXT DEFAULT '', error TEXT)""")
        return db
    except BaseException:
        db.close()
        raise


@contextlib.contextmanager
def _scheduler_lock(directory):
    # Kernel locks survive neither a crash nor a reboot. Only the current
    # lock holder may recover running rows or publish a completed transfer.
    with _file(directory, "scheduler.lock").open("a+b") as lock:
        try:
            if os.name == "nt":
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (BlockingIOError, PermissionError):
            raise ValueError("Another scheduler owns this queue.") from None
        yield


def _endpoint(entries, name, allow_loopback):
    entry = (entries or {}).get(name)
    if not entry or entry["kind"] == "oauth":
        raise ValueError("Choose a reviewed stream, socket or sync endpoint.")
    if entry["loopback"] and not allow_loopback:
        raise ValueError("Local fixtures require --allow-loopback.")
    return entry


def _fingerprint(name, entry):
    return hashlib.sha256(json.dumps([name, entry], sort_keys=True).encode()).hexdigest()


def _get(db, job_id):
    job = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
    if job is None:
        raise ValueError("Unknown job ID.")
    return job


def _status(job):
    return {k: job[k] for k in ("id", "endpoint", "kind", "state", "attempts", "retries", "completed",
                                "runs", "bytes", "due", "error")} | {"hasResult": job["result"] is not None}


def _enqueue(db, name, entry, options=None, request=None):
    if db.execute("SELECT count(*) FROM jobs").fetchone()[0] >= 128:
        # Leave the desktop slot pending while the scheduler drains other jobs.
        if request:
            return None
        raise ValueError("Queue full. Forget completed jobs before adding more.")
    kind = entry["kind"]
    if options:
        if options.messages is not None and kind != "socket":
            raise ValueError("--messages is only for sockets.")
        if (options.runs is not None or options.interval is not None) and kind != "sync":
            raise ValueError("--runs and --interval are only for sync.")
    delay = _number(options.delay, 0, 86400, "--delay") if options else 0
    retries = _number(options.retries, 0, 5, "--retries") if options else 0
    messages = _number(options.messages, 1, 256, "--messages") if options and options.messages is not None else 1
    runs = _number(options.runs, 1, 1440, "--runs") if options and options.runs is not None else 1
    interval = _number(options.interval, 1, 3600, "--interval") if options and options.interval is not None else 60
    job_id = request or uuid.uuid4().hex
    db.execute("""INSERT INTO jobs (id, endpoint, kind, fingerprint, desktop, state, due,
                  retries, messages, runs, interval) VALUES (?,?,?,?,?,'queued',?,?,?,?,?)""",
               (job_id, name, kind, _fingerprint(name, entry), request is not None, time.time() + delay,
                retries, messages, runs, interval))
    return _get(db, job_id)


def _data(directory, job, attempt):
    if not _matches("[0-9a-f]{32}", job["id"]) or type(attempt) is not int or attempt < 1:
        raise ValueError("Invalid job record.")
    return _file(directory, f"job-{job['id']}-{attempt}.data")


def _manage(db, directory, args):
    with db:
        db.execute("BEGIN IMMEDIATE")
        job = _get(db, args.id)
        if args.operation == "cancel" and job["state"] not in TERMINAL:
            state = "cancelling" if job["state"] in ("running", "cancelling") else "cancelled"
            db.execute("UPDATE jobs SET state=?, due=NULL, error=NULL WHERE id=?", (state, args.id))
            job = _get(db, args.id)
        elif args.operation == "result":
            if job["result"] is None:
                raise ValueError("No complete result yet.")
            source = _data(directory, job, job["result"]).open("rb")
        elif args.operation == "forget":
            if job["state"] not in TERMINAL:
                raise ValueError("Wait for a terminal state before forgetting a job.")
            if job["desktop"]:
                mailbox = _mailbox(directory, job["fingerprint"])
                if _request(mailbox) == job["id"]:
                    (mailbox / "request").unlink()
                reply = _file(mailbox, "reply")
                if reply.exists() and reply.stat().st_size <= 131072:
                    record = json.loads(reply.read_bytes())
                    if isinstance(record, dict) and record.get("id") == job["id"]:
                        reply.unlink()
            db.execute("DELETE FROM jobs WHERE id=?", (args.id,))
    if args.operation == "result":
        with source:
            shutil.copyfileobj(source, sys.stdout.buffer)
    elif args.operation == "forget":
        if job["result"] is not None:
            _data(directory, job, job["result"]).unlink(missing_ok=True)
        print(json.dumps({"forgotten": args.id}))
    else:
        print(json.dumps(_status(job)))


def _recover(db, directory):
    with db:
        db.execute("BEGIN IMMEDIATE")
        for job in db.execute("SELECT * FROM jobs WHERE state IN ('running', 'cancelling')").fetchall():
            _data(directory, job, job["attempts"]).unlink(missing_ok=True)
            if job["state"] == "running":
                db.execute("""UPDATE jobs SET state='queued', due=?, bytes=0, error='interrupted'
                              WHERE id=?""", (time.time(), job["id"]))
            else:
                db.execute("UPDATE jobs SET state='cancelled' WHERE id=?", (job["id"],))


def _claim(db, entries, args):
    with db:
        db.execute("BEGIN IMMEDIATE")
        job = db.execute("""SELECT * FROM jobs WHERE state IN ('queued','retrying') AND due<=?
                            AND (desktop=0 OR endpoint=?) ORDER BY due, rowid LIMIT 1""",
                         (time.time(), args.desktop)).fetchone()
        if not job:
            return None, None
        entry = (entries or {}).get(job["endpoint"])
        if not entry or _fingerprint(job["endpoint"], entry) != job["fingerprint"]:
            db.execute("UPDATE jobs SET state='failed', due=NULL, error='endpoint changed' WHERE id=?", (job["id"],))
            return _get(db, job["id"]), None
        _endpoint(entries, job["endpoint"], args.allow_loopback)
        db.execute("""UPDATE jobs SET state='running', due=NULL, attempts=attempts+1,
                      bytes=0, error=NULL WHERE id=?""", (job["id"],))
        return _get(db, job["id"]), entry


def _finish(db, directory, job, size, outcome):
    # Publish by committing the attempt number, never by overwriting the old
    # snapshot. A competing cancellation wins until this transaction begins.
    with db:
        db.execute("BEGIN IMMEDIATE")
        old = job["result"]
        result, etag = old, job["etag"]
        completed, failures = job["completed"], job["failures"]
        due = error = None
        if _get(db, job["id"])["state"] == "cancelling":
            state = "cancelled"
        elif outcome is None:
            failures += 1
            state, error = "failed", "transfer failed"
            if failures <= job["retries"]:
                state, due = "retrying", time.time() + 2 ** (failures - 1)
        else:
            if outcome["updated"]:
                result, etag = job["attempts"], outcome["etag"]
            completed += 1
            failures = 0
            state = "succeeded"
            if completed < job["runs"]:
                state, due = "queued", time.time() + job["interval"]
        db.execute("""UPDATE jobs SET state=?, due=?, bytes=?, result=?, etag=?, completed=?,
                      failures=?, error=? WHERE id=?""",
                   (state, due, size, result, etag, completed, failures, error, job["id"]))
        final = _get(db, job["id"])
    obsolete = job["attempts"] if result == old else old
    if obsolete is not None:
        _data(directory, job, obsolete).unlink(missing_ok=True)
    return final


def _transfer(db, directory, job, entry, binary):
    target = _data(directory, job, job["attempts"])
    config = dict(entry, scheduled=True, messages=job["messages"])
    if job["result"] is not None and _data(directory, job, job["result"]).exists():
        config["etag"] = job["etag"]
    spec = binary.parent / "job.json"
    spec.write_text(json.dumps(config), encoding="utf-8")
    outcome = last_size = None
    # Never feed renderer input to netkit. Its stdin is a parent-liveness pipe.
    with target.open("xb") as output, tempfile.TemporaryFile() as metadata:
        deadline = time.monotonic() + entry["timeoutSeconds"] + 2
        with subprocess.Popen([binary, spec], stdin=subprocess.PIPE, stdout=output, stderr=metadata) as process:
            try:
                while process.poll() is None:
                    size = target.stat().st_size
                    if size != last_size:
                        with db:
                            db.execute("UPDATE jobs SET bytes=? WHERE id=? AND state='running'", (size, job["id"]))
                    current = _get(db, job["id"])
                    if time.monotonic() >= deadline or current["state"] == "cancelling":
                        break
                    if job["desktop"] and size != last_size:
                        _publish(_mailbox(directory, job["fingerprint"]), directory, current)
                    last_size = size
                    try:
                        process.wait(timeout=0.15)
                    except subprocess.TimeoutExpired:
                        pass
                if process.returncode == 0:
                    outcome = {"updated": True, "etag": ""}
                    if job["kind"] == "sync":
                        metadata.seek(0)
                        outcome = json.load(metadata)
                    os.fsync(output.fileno())
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()
    return _finish(db, directory, job, target.stat().st_size, outcome)


def _mailbox(directory, fingerprint):
    import cli

    if not _matches("[a-f0-9]{64}", fingerprint):
        raise ValueError("Invalid desktop endpoint.")
    return cli.local(directory, "desktop-" + fingerprint)


def _request(mailbox):
    import cli

    # The helper links a complete token into the request slot, then removes
    # its temporary name. During publication it may have two hard links.
    request = cli.local(mailbox, "request")
    if not request.exists():
        return None
    if not request.is_file():
        raise ValueError("Expected a regular desktop request.")
    with request.open("rb") as stream:
        token = stream.read(33)
    if not re.fullmatch(b"[a-f0-9]{32}", token):
        raise ValueError("Invalid desktop request.")
    return token.decode()


def _desktop_entry(config, entries, name, allow_loopback):
    if "capillary-jobs" not in config.get("services", {}).get("process", []):
        raise ValueError("Declare capillary-jobs in services.process first.")
    return _endpoint(entries, name, allow_loopback)


def _helper(directory, project, args, entry):
    import cli

    if args.app and cli.SYSTEM not in ("macos", "windows"):
        raise ValueError("The desktop process service requires macOS or Windows.")
    mailbox = _mailbox(directory, _fingerprint(args.endpoint, entry))
    mailbox.mkdir(mode=0o700, exist_ok=True)
    binary = _file(directory, "capillary-jobs.exe" if os.name == "nt" else "capillary-jobs")
    location = base64.b64encode(str(mailbox).encode()).decode()
    _build(binary, "-ldflags", "-X main.location=" + location, "./helper")
    print(binary)
    if args.app:
        bundle, exe = cli.build(project, dev_output=cli.local(project, ".capillary/jobs"))
        helper = exe.parent / binary.name
        with helper.open("xb") as output, binary.open("rb") as source:
            shutil.copyfileobj(source, output)
        helper.chmod(0o755)
        if cli.SYSTEM == "macos":
            cli.run("codesign", "--force", "--sign", "-", helper)
            cli.run("codesign", "--force", "--sign", "-", bundle)
            cli.run("codesign", "--verify", "--strict", "--deep", bundle)
        print(exe)


def _desktop(db, directory, name, entry):
    fingerprint = _fingerprint(name, entry)
    mailbox = _mailbox(directory, fingerprint)
    with db:
        db.execute("BEGIN IMMEDIATE")
        job_id = _request(mailbox)
        if not job_id:
            return
        job = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if not job:
            job = _enqueue(db, name, entry, request=job_id)
            if not job:
                return
        if not job["desktop"] or job["fingerprint"] != fingerprint:
            raise ValueError("Desktop request does not match the job.")
        _publish(mailbox, directory, job)


def _publish(mailbox, directory, job):
    reply = _status(job)
    if job["state"] == "succeeded" and job["bytes"] <= 65536:
        with _data(directory, job, job["result"]).open("rb") as source:
            reply["base64"] = base64.b64encode(source.read(65536)).decode()
    pending = _file(mailbox, "reply.tmp")
    pending.unlink(missing_ok=True)
    with pending.open("x", encoding="utf-8") as stream:
        json.dump(reply, stream)
        stream.flush()
        os.fsync(stream.fileno())
    pending.replace(_file(mailbox, "reply"))
    if job["state"] in TERMINAL:
        (mailbox / "request").unlink()


def _schedule(args, project, config, directory, db):
    limit = _number(args.limit, 1, 1440, "--limit")
    wait = _number(args.wait, 0, 86400, "--wait")
    entries = _load(project)
    if args.desktop is not None:
        desktop = _desktop_entry(config, entries, args.desktop, args.allow_loopback)
    _recover(db, directory)
    with tempfile.TemporaryDirectory() as temp:
        binary = Path(temp) / ("netkit.exe" if os.name == "nt" else "netkit")
        _build(binary, ".")
        end = time.monotonic() + wait
        previous = signal.signal(signal.SIGTERM, signal.default_int_handler)
        try:
            while limit and (not wait or time.monotonic() < end):
                if args.desktop:
                    _desktop(db, directory, args.desktop, desktop)
                job, entry = _claim(db, entries, args)
                if not job:
                    if not wait:
                        break
                    time.sleep(min(0.25, max(0, end - time.monotonic())))
                    continue
                if entry:
                    job = _transfer(db, directory, job, entry, binary)
                if job["desktop"]:
                    with db:
                        db.execute("BEGIN IMMEDIATE")
                        mailbox = _mailbox(directory, job["fingerprint"])
                        if _request(mailbox) == job["id"]:
                            _publish(mailbox, directory, job)
                print(json.dumps(_status(job)), flush=True)
                limit -= 1
        finally:
            signal.signal(signal.SIGTERM, previous)
            _recover(db, directory)
