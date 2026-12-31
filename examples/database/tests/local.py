"""Exercise a real snapshot via the native Mac smoke host and check it on disk."""
from pathlib import Path
import os
import sqlite3
import subprocess
import tempfile

app = Path(__file__).resolve().parents[1]
sdk = app.parents[1]
with tempfile.TemporaryDirectory() as work:
    snapshot = Path(work) / "café ?#100%.sqlite"
    db = sqlite3.connect(snapshot)
    db.executescript("""
        CREATE TABLE "a ""table" ("select" INTEGER PRIMARY KEY, "payload, raw" BLOB, note TEXT);
        INSERT INTO "a ""table" VALUES(9223372036854775807, x'ff00', '<b>100%_</b>');
        INSERT INTO "a ""table" VALUES(-2, NULL, 'second');
        CREATE VIEW "visible" AS SELECT note FROM "a ""table";
    """)
    db.close()
    original = snapshot.read_bytes()
    stamp = snapshot.stat().st_mtime_ns
    subprocess.run([sdk / "capillary", "smoke", app,
                    "--script", app / "tests/local.js", "--timeout", "45"], check=True, env=dict(os.environ, QUARRY_DATABASE=str(snapshot)))
    assert snapshot.read_bytes() == original and snapshot.stat().st_mtime_ns == stamp
    assert list(Path(work).iterdir()) == [snapshot], "Unexpected SQLite sidecar"
    print("Local snapshot and directory unchanged")
