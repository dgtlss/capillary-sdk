import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { zip } from "../renderer/index.js";

const files = [
  { name: "a/文.txt", data: "café" },
  { name: "a/b.bin", data: Uint8Array.of(7, 0, 255).subarray(1) },
  { name: "empty", data: "" }
];
const bytes = zip(files);
assert.deepEqual(bytes, zip(files));
const buffer = Buffer.from(bytes);
assert.equal(buffer.readUInt32LE(0), 0x04034b50);
assert.equal(buffer.readUInt16LE(6), 0x0800);
assert.equal(buffer.readUInt16LE(8), 0);
assert.equal(buffer.readUInt32LE(buffer.length - 22), 0x06054b50);
assert.equal(buffer.readUInt16LE(buffer.length - 12), files.length);
const central = buffer.readUInt32LE(buffer.length - 6);
assert.equal(buffer.readUInt32LE(central), 0x02014b50);
assert.equal(buffer.readUInt32LE(central + 42), 0);
assert.ok(buffer.includes("a/文.txtcafé"));
assert.equal(zip([]).length, 22);
assert.equal(Buffer.from(zip([{ name: "test", data: "123456789" }])).readUInt32LE(14), 0xcbf43926);
for (const name of ["", "//x", "a//b", "dir/", "C:a", "../x", "./x", "a/../b", "a\\b",
  "NUL.txt", "prn", "LPT1", "a. ", "a\0b", "\ud800", "é".repeat(32768)]) {
  assert.throws(() => zip([{ name, data: "" }]));
}
for (const pair of [["a", "A"], ["A", "a/b"], ["x/y", "x"], ["é", "e\u0301"]]) {
  assert.throws(() => zip(pair.map(name => ({ name, data: "" }))), RangeError);
}
assert.throws(() => zip([{ name: "x", data: [] }]), TypeError);
assert.throws(() => zip(new Array(65535)), RangeError);

// Also check the file against an independent reader when Python is installed.
const check = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", String.raw`
import sys, io, zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    assert z.testzip() is None
    assert z.namelist() == ["a/文.txt", "a/b.bin", "empty"]
    assert z.read("a/文.txt") == "café".encode()
    assert z.read("a/b.bin") == b"\x00\xff"
    assert z.read("empty") == b""
    assert all(info.compress_type == zipfile.ZIP_STORED for info in z.infolist())
`], { input: bytes, encoding: "utf8" });
if (check.error?.code === "ENOENT") {
  console.warn("Python 3 unavailable, skipping independent archive reader test");
} else {
  assert.ifError(check.error);
  assert.equal(check.status, 0, check.stderr);
}
