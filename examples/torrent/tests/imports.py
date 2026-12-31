"""Run the native Torrent import test. --large writes a temporary 2.26 GB CSV."""
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

app = Path(__file__).resolve().parents[1]
sdk = app.parents[1]


def check(path):
    subprocess.run([sys.executable, sdk / "capillary", "smoke", app, "--input", path,
                    "--script", app / "tests/imports.js", "--timeout", "180"], check=True)


with tempfile.TemporaryDirectory() as tmp:
    db = Path(tmp) / "orders.sqlite"
    connection = sqlite3.connect(db)
    connection.executescript("""
        CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT);
        INSERT INTO customers VALUES(1, 'Sage');
        CREATE TABLE orders(n INTEGER);
        INSERT INTO orders VALUES(42);
    """)
    connection.close()
    check(db)

    csv = Path(tmp) / "large.csv"
    repeats = 1000 if "--large" in sys.argv else 5
    with csv.open("wb") as f:
        f.write(b"id,payload\n")
        row = b"321," + b"0123456789" * 22 + b"\r\n"
        for i in range(repeats):
            f.write(row * (9999 if i == repeats - 1 else 10000))
        f.write(b'999,"last, record"\r\n')
    check(csv)
    with csv.open("rb") as f:
        f.seek(-20, 2)
        assert f.read().endswith(b'999,"last, record"\r\n')
