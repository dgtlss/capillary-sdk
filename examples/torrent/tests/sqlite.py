"""Compare Torrent's standalone reader to Python SQLite. Run with python3 tests/sqlite.py."""
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile


# Build just the reader in a disposable app. Every chunk uses a newly opened fd.
MAIN = r'''
namespace app

priv fn dump(path: str, name: str, other: str) -> u8 needs { std.sys.Fs, std.sys.Stdio } fails { std.sys.IoError } {
    let fd = std.sys.Fs.open(path, .ReadNonBlockNoFollow)?
    defer std.sys.Fs.close_quiet(move fd)
    let names = sqlite_tables(fd) ?? return 2
    std.sys.Stdio.write_out("${std.json.encode(names)}\n")?
    let c = sqlite_begin(fd, name) ?? return 3
    std.sys.Stdio.write_out("${std.json.encode(c.columns)}\n")?
    while !c.done {
        let next = std.sys.Fs.open(other, .ReadNonBlockNoFollow)?
        defer std.sys.Fs.close_quiet(move next)
        let rows = sqlite_next(mut c, next) ?? return 4
        if rows.len() > 256 || (rows.is_empty() && !c.done) { return 5 }
        std.sys.Stdio.write_out("${std.json.encode(rows)}\n")?
    }
    0
}

pub fn main() -> u8 fails { std.sys.IoError } {
    provide { std.sys.Host } {
        let args = std.os.args()
        dump(args[0], args[1], args[2])?
    }
}
'''


def read(path, name, other=None, expected=0):
    proc = subprocess.run(
        [str(reader), str(path), name, str(other or path)],
        capture_output=True, timeout=10,
    )
    assert proc.returncode == expected, (path, name, proc.returncode, proc.stderr, proc.stdout[:300])
    if not expected:
        names, columns, *chunks = map(json.loads, proc.stdout.splitlines())
        return names, columns, [row for chunk in chunks for row in chunk]


def cell(value):
    if value is None:
        return ""
    if isinstance(value, bytes):
        return f"X'{value.hex()}'"
    return str(value)


def check_database(size):
    path = temp / f"rows-{size}.db"
    c = sqlite3.connect(path)
    c.execute(f"PRAGMA page_size={size}")
    c.executescript("""
        CREATE TABLE "a ""table" (
            "primary" INTEGER PRIMARY KEY AUTOINCREMENT,
            [value,with spaces] TEXT NOT NULL, `tick``name` BLOB,
            n NUMERIC(9, 3) CHECK(n IN (0, 1, 0.25)), hi, lo,
            CONSTRAINT "unique" UNIQUE("primary", hi)
        );
        CREATE TABLE empty(a);
        CREATE TABLE table_key(a, /* () */ 'b''s' integer, PRIMARY KEY([b's] DESC));
        INSERT INTO table_key VALUES('value', -11);
        CREATE TABLE descending(a INTEGER PRIMARY KEY DESC);
        INSERT INTO descending VALUES(NULL);
        CREATE TABLE composite(a INTEGER, b INTEGER, PRIMARY KEY (a,b));
        INSERT INTO composite VALUES(23,1);
        CREATE TABLE omitted(a PRIMARY KEY) WITHOUT ROWID;
        CREATE VIEW v AS SELECT * FROM empty;
    """)
    numbers = [-(2**63), -(2**47), -2147483649, -2147483648, -8388608, -32768,
               -128, -1, 0, 1, 127, 128, 32768, 8388608, 2147483648, 2**47, 2**63 - 1]
    rows = [(i, "🌲" * (20 + i % 30), bytes([i % 256, 0]), (0, 1, 0.25)[i % 3],
             numbers[i % len(numbers)], None) for i in range(-500, 1100)]
    rows += [(2**63 - 1, "over" * 70000, bytes(range(256)) * 900, 1, None, -(2**63))]
    c.executemany('INSERT INTO "a ""table" VALUES(?,?,?,?,?,?)', rows)
    for i in range(40):
        c.execute(f"CREATE TABLE extra{i}(id INTEGER PRIMARY KEY, text TEXT DEFAULT 'a,b')")
    c.execute("CREATE TABLE wide(" + ",".join(f"x{i}" for i in range(129)) + ")")
    if sqlite3.sqlite_version_info >= (3, 31):
        c.execute("CREATE TABLE generated(x, y AS (x+1))")
    c.commit()
    expected = c.execute('SELECT * FROM "a ""table" ORDER BY rowid').fetchall()
    c.close()
    names, columns, got = read(path, 'a "table')
    assert names == ['a "table', 'empty', 'table_key', 'descending', 'composite'] + [
        f'extra{i}' for i in range(40)
    ]
    assert columns == ['primary', 'value,with spaces', 'tick`name', 'n', 'hi', 'lo']
    assert got == [[cell(v) for v in row] for row in expected]
    assert read(path, 'table_key')[1:] == (['a', "b's"], [['value', '-11']])
    assert read(path, 'descending')[2] == [['']]
    assert read(path, 'composite')[2] == [['23', '1']]
    assert read(path, 'empty')[2] == []
    read(path, 'omitted', expected=3)
    read(path, 'empty; DROP TABLE empty', expected=3)
    other = temp / "copy.db"
    shutil.copyfile(path, other)
    read(path, 'table_key', other, expected=4)


def check_invalid():
    path = temp / "bad.db"
    c = sqlite3.connect(path)
    c.executescript("""
        PRAGMA page_size=512;
        CREATE TABLE t(a INTEGER PRIMARY KEY, b);
        INSERT INTO t VALUES(1,'value');
        CREATE TABLE overflow(a);
        INSERT INTO overflow VALUES(zeroblob(3000));
        CREATE TABLE large(a);
        INSERT INTO large VALUES(zeroblob(1048577));
        CREATE TABLE changed(a);
        INSERT INTO changed VALUES(1);
        ALTER TABLE changed ADD COLUMN b DEFAULT 42;
    """)
    c.close()
    read(path, 'large', expected=4)
    read(path, 'changed', expected=4)
    original = path.read_bytes()
    start = 512 + int.from_bytes(original[520:522], 'big')
    for offset, replacement, status in [
        (0, b'bad', 2), (16, b'\x01\x01', 2), (18, b'\x02\x02', 2),
        (59, b'\x02', 2), (105, b'\xff\xff', 2), (515, b'\xff\xff', 3),
        (520, b'\xff\xff', 4), (start, b'\xff' * 9, 4), (start + 2, b'\xff', 4),
        (start + 4, b'\x0a', 4), (start + 5, b'\xff', 4),
    ]:
        data = bytearray(original)
        data[offset:offset + len(replacement)] = replacement
        path.write_bytes(data)
        read(path, 't', expected=status)
    data = bytearray(original)
    data[1532:1536] = (3).to_bytes(4, 'big')  # overflow chain points to its own root
    path.write_bytes(data)
    read(path, 'overflow', expected=4)
    path.write_bytes(original[:-1])
    read(path, 't', expected=2)


if __name__ == "__main__":
    src = Path(__file__).resolve().parents[1] / "src" / "sqlite.blood"
    blood = shutil.which("blood") or Path.home() / ".blood" / "bin" / "blood"
    with tempfile.TemporaryDirectory() as folder:
        temp = Path(folder)
        reader = temp / ("reader.exe" if os.name == "nt" else "reader")
        shutil.copyfile(src, temp / "sqlite.blood")
        (temp / "main.blood").write_text(MAIN)
        (temp / "package.blood").write_text('Package { name: "app" }\n')
        subprocess.run([blood, "build", "app.main", "--offline", "-o", reader], cwd=temp, check=True)
        for page_size in (512, 4096, 65536):
            check_database(page_size)
        check_invalid()
        print("SQLite reader passed")
