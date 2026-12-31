"""One explicitly selected, offline SQLite file. No renderer paths or SQL."""
import sqlite3
import time
from contextlib import closing
from pathlib import Path

PAGE_SIZE = 25


def fingerprint(path):
    if path.resolve(strict=True) != path or not path.is_file():
        raise ValueError("Choose a regular SQLite file without links.")
    for suffix in ("-wal", "-journal", "-shm"):
        if Path(str(path) + suffix).exists():
            raise ValueError("Close the database and checkpoint it, or choose a standalone backup.")
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def quoted(name):
    return '"' + name.replace('"', '""') + '"'


def authorize(action, first, second, schema, trigger):
    if action == sqlite3.SQLITE_SELECT or (action == sqlite3.SQLITE_READ and schema == "main"):
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and second in ("typeof", "length", "substr"):
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


class Browser:
    def __init__(self, path):
        self.path = Path(path)
        self.identity = fingerprint(self.path)
        if self.identity[2] < 100:
            raise ValueError("Choose an existing SQLite database.")

    def check(self):
        if fingerprint(self.path) != self.identity:
            raise ValueError("The database changed. Choose it again to inspect the new version.")

    def page(self, index=0, offset=0):
        self.check()
        if type(index) is not int or type(offset) is not int or min(index, offset) < 0:
            raise ValueError("Unknown table or page.")
        uri = self.path.as_uri() + "?mode=ro&immutable=1"
        try:
            with closing(sqlite3.connect(uri, uri=True, timeout=1)) as db:
                db.execute("PRAGMA query_only=ON")
                db.execute("PRAGMA trusted_schema=OFF")
                deadline = time.monotonic() + 1
                db.set_progress_handler(lambda: int(time.monotonic() > deadline), 1000)
                page = self.read(db, index, offset)
        except sqlite3.Error as exc:
            raise ValueError("Cannot read this database. Choose a standalone SQLite file with ordinary tables.") from exc
        self.check()
        return page

    def read(self, db, index, offset):
        # Exclude virtual tables, shadow tables, views and SQLite internals.
        if sqlite3.sqlite_version_info < (3, 37):
            raise ValueError("Browsing requires SQLite 3.37 or newer.")
        names = [row[0] for row in db.execute(
            "SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' "
            "AND name NOT GLOB 'sqlite_*' ORDER BY name LIMIT 257")]
        if len(names) > 256 or any(len(name) > 128 for name in names):
            raise ValueError("Choose a file with up to 256 tables and table names of up to 128 characters.")
        page = dict(file=self.path.name, size=self.identity[2], tables=names, selected=index,
                    columns=[], rows=[], offset=offset, more=False)
        if not names and index == offset == 0:
            return page
        if index >= len(names):
            raise ValueError("Unknown table.")
        name = names[index]
        columns = db.execute("SELECT name,type,pk FROM pragma_table_xinfo(?) WHERE hidden=0 LIMIT 33",
                             (name,)).fetchall()
        page["columns"] = [dict(name=key[:128], type=kind[:64], primary=bool(pk)) for key, kind, pk in columns[:32]]
        page["wide"] = len(columns) > 32
        # Limit values inside SQLite. Never bring binary data or whole large cells into Python.
        expressions = []
        for key, _, _ in columns[:32]:
            field = quoted(key)
            expressions.append(f"CASE typeof({field}) WHEN 'blob' THEN length({field}) "
                               f"ELSE substr(CAST({field} AS TEXT),1,161) END")
        db.set_authorizer(authorize)
        query = f"SELECT {','.join(expressions)} FROM main.{quoted(name)} LIMIT ? OFFSET ?"
        rows = db.execute(query, (PAGE_SIZE + 1, offset)).fetchall()
        page["more"] = len(rows) > PAGE_SIZE
        page["rows"] = [[dict(bytes=v) if isinstance(v, int) else v[:160] + "…" if v and len(v) > 160 else v
                         for v in row] for row in rows[:PAGE_SIZE]]
        return page
