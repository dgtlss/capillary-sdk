import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { xlsx } from "../renderer/index.js";

const wide = new Array(16384);
wide[25] = "Z";
wide[26] = "AA";
wide[16383] = "XFD";
const sheets = [
  { name: 'A & "B"', rows: [[' =1<&> 😀\r\n', 3.5, null, true, false, "=1+2", "_x000D_"], wide] },
  { name: "Other", rows: [] }
];
const bytes = xlsx(sheets);
assert.deepEqual(bytes, xlsx(sheets));
const packageBytes = Buffer.from(bytes);
assert.equal(packageBytes.readUInt32LE(0), 0x04034b50);
assert.equal(packageBytes.readUInt32LE(packageBytes.length - 22), 0x06054b50);
assert.equal(packageBytes.readUInt16LE(packageBytes.length - 12), 6);
assert.ok(packageBytes.includes('<sheet name="A &amp; &quot;B&quot;" sheetId="1" r:id="rId1"/>'));
assert.ok(packageBytes.includes('<c r="B1" t="n"><v>3.5</v></c>'));
assert.ok(packageBytes.includes('<c r="D1" t="b"><v>1</v></c>'));
assert.ok(packageBytes.includes('<c r="XFD2" t="inlineStr">'));
assert.ok(packageBytes.includes('<t xml:space="preserve">=1+2</t>'));
assert.ok(!packageBytes.includes("<f>"));
assert.throws(() => xlsx([]), RangeError);
assert.throws(() => xlsx([sheets[1], { name: "other", rows: [] }]), RangeError);
for (const name of ["", " ", "x/y", "'foo", "x]", "hi*", "hi:", "History", "x".repeat(32)]) {
  assert.throws(() => xlsx([{ name, rows: [] }]), RangeError);
}
for (const value of [NaN, Infinity, {}, "\0", "\ud800", "a".repeat(32768)]) {
  assert.throws(() => xlsx([{ name: "A", rows: [[value]] }]));
}
assert.throws(() => xlsx([{ name: "A", rows: [new Array(16385)] }]), RangeError);
assert.throws(() => xlsx([{ name: "A", rows: new Array(1048577) }]), RangeError);

// Also check the file against an independent reader when Python is installed.
const check = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", String.raw`
import sys, io, zipfile, xml.etree.ElementTree as ET
z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None
docs = {name: ET.fromstring(z.read(name)) for name in z.namelist()}
types = {e.get("PartName") for e in docs["[Content_Types].xml"] if e.get("PartName")}
assert types == {"/" + path for path in docs if path.startswith("xl/") and path.endswith(".xml")}
workbook = docs[docs["_rels/.rels"][0].get("Target")]
rels = {e.get("Id"): e.get("Target") for e in docs["xl/_rels/workbook.xml.rels"]}
sheets = workbook.findall(".//{*}sheet")
assert [s.get("name") for s in sheets] == ['A & "B"', "Other"]
rid = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
first, second = [docs["xl/" + rels[s.get(rid)]] for s in sheets]
assert not second.findall(".//{*}row")
assert not first.findall(".//{*}f")
cells = {c.get("r"): (c.get("t"), "".join(c.itertext())) for c in first.findall(".//{*}c")}
assert cells == {
    "A1": ("inlineStr", " =1<&> 😀\r\n"), "B1": ("n", "3.5"),
    "D1": ("b", "1"), "E1": ("b", "0"), "F1": ("inlineStr", "=1+2"),
    "G1": ("inlineStr", "_x005F_x000D_"), "Z2": ("inlineStr", "Z"),
    "AA2": ("inlineStr", "AA"), "XFD2": ("inlineStr", "XFD")
}, cells
`], { input: bytes, encoding: "utf8" });
if (check.error?.code === "ENOENT") {
  console.warn("Python 3 unavailable, skipping independent archive reader test");
} else {
  assert.ifError(check.error);
  assert.equal(check.status, 0, check.stderr);
}
