"""Local SQLite worker. Blood supplies the operation, native path and query on stdin."""
import json
import math
import os
import signal
import sqlite3
import stat
import sys
import time
from urllib.parse import quote


LATEST = """SELECT order_id, customer, city, status,
       channel, total_usd, placed_at
FROM orders
ORDER BY order_id DESC;"""


def sample(root):
    import tempfile
    folder = os.path.join(root or os.path.expanduser("~/Library/Caches/dev.capillary.quarry"), "sample")
    os.makedirs(folder, mode=0o700, exist_ok=True)
    path = os.path.join(folder, "market-v1.sqlite")
    if not os.path.exists(path):
        fd, temp = tempfile.mkstemp(dir=folder)
        os.close(fd)
        try:
            db = sqlite3.connect(temp)
            try:
                with open(os.path.join(os.path.dirname(__file__), "sample.sql"), encoding="utf-8") as script:
                    db.executescript(script.read())
            finally:
                db.close()
            os.replace(temp, path)
        finally:
            if os.path.exists(temp):
                os.unlink(temp)
    return path


def authorize(action, arg, function, schema, source):
    if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_RECURSIVE):
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and function.lower() not in (
        "load_extension", "readfile", "writefile", "fts3_tokenizer", "eval", "edit", "shell"
    ):
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


def catalog(db, name):
    tables = []
    size = 0
    for table, kind in db.execute("""
        SELECT name, type FROM sqlite_schema
        WHERE type IN ('table','view') AND name NOT GLOB 'sqlite_*'
        ORDER BY type, name COLLATE NOCASE
    """):
        try:
            fields = [[r[1], r[2], bool(r[5])] for r in db.execute(
                "PRAGMA table_xinfo(" + identifier(table) + ")") if r[6] != 1]
        except sqlite3.DatabaseError:
            fields = []  # A view can reference an unavailable extension.
        entry = dict(name=table, kind=kind, fields=fields)
        size += len(json.dumps(entry))
        if size > 700000:
            raise ValueError("The schema is too large to display.")
        tables.append(entry)
    return dict(name=name, tables=tables, version=sqlite3.sqlite_version)


def value(cell):
    if isinstance(cell, bytes):
        return {"blob": len(cell), "hex": cell[:32].hex()}
    if isinstance(cell, str) and len(cell) > 4096:
        return {"text": cell[:4096], "size": len(cell)}
    if isinstance(cell, int) and abs(cell) >= 2**53:
        return {"integer": str(cell)}
    if isinstance(cell, float) and not math.isfinite(cell):
        return str(cell)
    return cell


def query(db, q, count, example):
    offset = q["offset"]
    if example and q["sql"] == LATEST and not q["filter"]:
        # This immutable sample has dense, consecutive keys. Seek straight to
        # the starting key even for the final page, without scanning an OFFSET.
        if count:
            return db.execute("SELECT max(order_id) FROM orders").fetchone()[0]
        if not q["sort"] or q["sort"] == "order_id":
            descending = not q["sort"] or q["desc"]
            seek = ("<= (SELECT max(order_id) FROM orders) - " if descending else "> ")
            q["sql"] = LATEST.split("ORDER BY")[0] + "WHERE order_id " + seek + str(offset)
            q["sql"] += " ORDER BY order_id " + ("DESC" if descending else "ASC")
            offset = 0

    # A subquery keeps the user's LIMIT, joins, CTEs and ordering intact. The
    # SQLite authorizer, not SQL text matching, controls what may execute.
    sql = q["sql"].strip()
    if sql.endswith(";"):
        sql = sql[:-1]
    base = "SELECT * FROM (\n" + sql + "\n)"
    columns = [x[0] for x in db.execute(base + " LIMIT 0").description]
    if len(columns) > 256 or sum(map(len, columns)) > 32768:
        raise ValueError("Select fewer columns (up to 256) or shorten their aliases.")
    args = []
    if q["filter"]:
        keys = [q["column"]] if q["column"] else columns
        if not set(keys).issubset(columns):
            raise ValueError("Select an available filter column.")
        base += " WHERE " + " OR ".join(
            "instr(lower(CAST(" + identifier(k) + " AS TEXT)),lower(?1))>0" for k in keys)
        args.append(q["filter"])
    if count:
        return db.execute("SELECT count(*) FROM (" + base + ")", args).fetchone()[0]
    if q["sort"]:
        if q["sort"] not in columns:
            raise ValueError("Select an available sort column.")
        base += " ORDER BY " + identifier(q["sort"]) + (" DESC" if q["desc"] else " ASC")
    rows = []
    size = 0
    for record in db.execute(base + " LIMIT ? OFFSET ?", args + [q["limit"] + 1, offset]):
        if len(rows) == q["limit"]:
            return dict(columns=columns, rows=rows, more=True)
        row = list(map(value, record))
        size += len(json.dumps(row))
        if size > 750000:
            raise ValueError("Page too large. Reduce the page size or select fewer columns.")
        rows.append(row)
    return dict(columns=columns, rows=rows, more=False)


def run(op, path, root, data):
    example = not path
    name = os.path.basename(path) if path else "market.sqlite"
    path = path or sample(root)
    if not stat.S_ISREG(os.lstat(path).st_mode):
        raise ValueError("Select a regular database file.")
    if any(os.path.lexists(path + s) for s in ("-wal", "-journal")):
        raise ValueError("Use a standalone snapshot. Close the writer and checkpoint the database first.")
    # Immutable snapshots prevent SQLite from creating journals or SHM files.
    db = sqlite3.connect("file:" + quote(path) + "?mode=ro&immutable=1", uri=True)
    try:
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA hard_heap_limit=100663296")
        started = time.monotonic()
        db.set_progress_handler(lambda: time.monotonic() - started > 5, 5000)
        if op == "catalog":
            return dict(catalog(db, name), latest=LATEST if example else None)
        db.set_authorizer(authorize)
        answer = query(db, json.loads(data), op == "count", example)
        if op == "page":
            answer["ms"] = round((time.monotonic() - started) * 1000, 2)
        return answer
    finally:
        db.close()


if __name__ == "__main__":
    signal.alarm(20 if sys.argv[1] == "catalog" else 8)
    try:
        print(json.dumps(run(sys.argv[1], *json.load(sys.stdin)), separators=(",", ":")))
    except (sqlite3.Error, sqlite3.Warning, ValueError, OverflowError, MemoryError, OSError) as error:
        message = str(error) or "SQLite memory limit reached."
        if isinstance(error, OSError):
            message = "Could not access the database or sample cache."
        if "interrupted" in message:
            message = "Five-second query limit reached. Narrow the query and try again."
        print("SQLite · " + message[:1000])
