"""Run python3 tests/csv_index.py. Add --large for a 2.26 GB temporary CSV."""
import csv
import io
import json
import os
from pathlib import Path
import random
import shutil
import subprocess
import sys
import tempfile


# Build only csv.blood and exercise the same offset-based reads as the pager.
MAIN = r'''
namespace app

priv fn dump_row(fd: std.os.Fd, at: u64, end: u64) -> bool needs { std.sys.Fs, std.sys.Stdio } fails { std.sys.IoError } {
    let data = std.bytes.Bytes.with_capacity(end - at)
    if std.sys.Fs.read_at(fd, at, end - at, mut data)? != end - at { return false }
    let cells = csv_cells(data) ?? return false
    std.sys.Stdio.write_out("${std.json.encode(cells)}\n")?
    true
}

priv fn dump(path: str, mode: str) -> u8 needs { std.sys.Fs, std.sys.Stdio } fails { std.sys.IoError } {
    let fd = std.sys.Fs.open(path, .ReadNonBlockNoFollow)?
    defer std.sys.Fs.close_quiet(move fd)
    let size = std.sys.Fs.stat_fd(fd)?.len
    if mode == "cells" { return if dump_row(fd, 0, size)? { 0 } else { 2 } }
    let index = CsvIndex {}
    let at: u64 = 0
    let steps: u64 = 0
    while !index.done {
        let next = std.sys.Fs.open(path, .ReadNonBlockNoFollow)?
        defer std.sys.Fs.close_quiet(move next)
        if !csv_step(mut index, next, size) { return 2 }
        let end = index.offsets[index.offsets.len() - 1]
        if end <= at || end > size || end - at > 4194304 || index.done != (end == size) { return 3 }
        at = end
        steps += 1
    }
    let count = index.offsets.len() - 1
    if !csv_step(mut index, fd, size) || index.offsets.len() != count + 1 { return 4 }
    std.sys.Stdio.write_out("${std.json.encode(index.columns)}\n[$count,$steps,$at]\n")?
    if mode == "summary" {
        if !dump_row(fd, index.offsets[count - 1], at)? { return 5 }
    } else {
        std.sys.Stdio.write_out("${std.json.encode(index.offsets)}\n")?
        for i in 0..count {
            if !dump_row(fd, index.offsets[i], index.offsets[i + 1])? { return 5 }
        }
    }
    0
}

pub fn main() -> u8 fails { std.sys.IoError } {
    provide { std.sys.Host } {
        let args = std.os.args()
        dump(args[0], args[1])?
    }
}
'''


def read(mode="rows", invalid=False):
    proc = subprocess.run([reader, path, mode], capture_output=True, timeout=60)
    assert proc.returncode == (2 if invalid else 0), (mode, proc.returncode, proc.stderr, proc.stdout[:200])
    return [json.loads(line) for line in proc.stdout.splitlines()]


def encode(row):
    buf = io.StringIO(newline="")
    csv.writer(buf).writerow(row)
    return buf.getvalue().encode()


def check(columns, rows, bom=False, final_newline=True):
    data = bytearray(b"\xef\xbb\xbf" if bom else b"")
    offsets = []
    for fields in [columns, *rows]:
        data.extend(encode(fields))
        offsets.append(len(data))
    if not final_newline:
        del data[-2:]
        offsets[-1] -= 2
    path.write_bytes(data)
    header, (count, steps, end), boundaries, *parsed = read()
    assert header == columns and count == len(rows) and end == len(data)
    assert boundaries == offsets and parsed == rows
    assert steps == (2 if len(data) > 4194304 else 1)


def check_records():
    check(["id"], [], final_newline=False)
    check(["a", "b", "c"], [])
    check(["x,y", 'a"b', "line\nbreak"], [["", " ", ""], ["\ufeff", "a\r\nb", '"🍋"']], bom=True)
    check(["v"], [["x" * 65534], ['"' * 32766]])
    check(["v"], [["x" * 65536]], final_newline=False)
    check(list(map(str, range(128))), [[""] * 128], final_newline=False)
    rng = random.Random(32)
    rows = [["".join(rng.choices(' x,\r\n"λ🍋', k=rng.randrange(50))) for _ in range(4)] for _ in range(500)]
    check(["a", "b", "c", "d"], rows, final_newline=False)
    path.write_bytes(b'a,b\n1,\n,2\n,')
    assert read()[3:] == [["1", ""], ["", "2"], ["", ""]]


def check_boundaries():
    # The first read ends inside a UTF-8 sequence, a doubled quote, a
    # quoted newline or a CRLF. Keep every preceding record exactly 64 KiB.
    padding = [["p" * 65534]] * 63
    for value, split in [("🍋", 2), ('a"b', 3), ("a\nb", 3), ("x", 2)]:
        remaining = 65536 - len(encode(["v"])) - split
        check(["v"], padding + [["a" * (remaining - 2)], [value], ["tail"]])


def check_invalid():
    for record in (b"", b'a"b', b'"x"y', b'"unterminated\n', b'"x""', b"x\ry",
                   b"\xff", b'"\xed\xa0\x80"', b"x" * 65535 + b"\r\n", b"," * 128):
        path.write_bytes(record)
        read("cells", invalid=True)
        read(invalid=True)
        if record:
            path.write_bytes(b"v\n" + record)
            read(invalid=True)
    for data in (b"\xef\xbb\xbf", b"a,b\nx", b"a\nx,y", b"v\n" + b"x" * 4194304):
        path.write_bytes(data)
        read(invalid=True)
    path.write_bytes(b"x\ny\n")
    read("cells", invalid=True)


def check_scale(large):
    header = b"id,payload\r\n" if large else b"v\n"
    row = b"321," + b"0123456789" * 22 + b"\r\n" if large else b"x\n"
    with path.open("wb") as file:
        file.write(header)
        block = row * 10000
        for _ in range(1000):
            file.write(block)
    columns, (count, steps, end), last = read("summary")
    assert count == 10000000 and steps > 1 and end == len(header) + count * len(row)
    assert last == (["321", "0123456789" * 22] if large else ["x"])
    if not large:
        with path.open("ab") as file:
            file.write(row)
        read("summary", invalid=True)


if __name__ == "__main__":
    src = Path(__file__).resolve().parents[1] / "src" / "csv.blood"
    blood = shutil.which("blood") or Path.home() / ".blood" / "bin" / "blood"
    with tempfile.TemporaryDirectory() as folder:
        temp = Path(folder)
        path = temp / "data.csv"
        reader = temp / ("reader.exe" if os.name == "nt" else "reader")
        shutil.copyfile(src, temp / "csv.blood")
        (temp / "main.blood").write_text(MAIN)
        (temp / "package.blood").write_text('Package { name: "app" }\n')
        subprocess.run([blood, "build", "app.main", "--offline", "-o", reader], cwd=temp, check=True)
        check_records()
        check_boundaries()
        check_invalid()
        check_scale(False)
        if "--large" in sys.argv:
            check_scale(True)
        print("CSV index passed")
