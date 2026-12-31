import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { matrix, svg } from "../renderer/index.js";

// CIQRCodeGenerator, UTF-8 bytes of "capillary", level L, quiet zone removed.
const reference = `111111100101101111111
100000101101001000001
101110101100101011101
101110100101001011101
101110101000101011101
100000101001101000001
111111101010101111111
000000001111100000000
110100110110001110110
011010010100010011011
010110111110110101101
101010010011001001000
011110101000110011001
000000001011001101001
111111101100010111110
100000100001110100000
101110100101011110010
101110101011000110111
101110100010100111101
100000101100011110000
111111101011100101010`;
const actual = matrix("capillary", { mask: 7 }).map(row => row.map(Number).join("")).join("\n");
assert.equal(actual, reference);

// CIQRCodeGenerator at the remaining four version boundaries. Hash the
// ASCII 0/1 rows in reading order, without separators or quiet zones.
for (const [count, mask, hash] of [
  [32, 3, "c670394144db030665fe48bc32ca769784cd037adb1b503f6891675193cd5f86"],
  [53, 0, "77bfe888e5e2c60bd9d5243b0cb27f8d94029f7c05051bea2c8e6702101fe4f4"],
  [78, 7, "64068f434eefd3cf52cbdd3deef5d26b7db8064fc8a2a720898abf34898525d7"],
  [106, 1, "eb3bfa8f3c432b238ac8cf5aa90210e7c4a16a58ca3143e9062b97496c3c8da7"]
]) {
  const bits = matrix("a".repeat(count), { mask }).flat().map(Number).join("");
  assert.equal(createHash("sha256").update(bits).digest("hex"), hash);
}

for (const [n, size] of [[17, 21], [18, 25], [32, 25], [33, 29], [53, 29],
  [54, 33], [78, 33], [79, 37], [106, 37]]) {
  const grid = matrix("a".repeat(n));
  assert.equal(grid.length, size);
  assert.ok(grid.every(row => row.length === size && row.every(bit => typeof bit === "boolean")));
}
const text = "文".repeat(35);
const grid = matrix(text);
assert.equal(grid.length, 37);
const image = svg(text, { scale: 2 });
assert.match(image, /viewBox="0 0 45 45" width="90" height="90"/);
const raster = grid.map(row => row.map(() => false));
for (const [, x, y] of image.matchAll(/M(\d+) (\d+)h1v1h-1Z/g)) raster[y - 4][x - 4] = true;
assert.deepEqual(raster, grid);
assert.doesNotMatch(svg("<script>"), /<script>/);
assert.throws(() => matrix("a".repeat(107)), RangeError);
assert.throws(() => matrix(text + "a"), RangeError);
assert.throws(() => matrix("\ud800"), TypeError);
assert.throws(() => matrix("x", { mask: 8 }), RangeError);
assert.throws(() => svg("x", { scale: "<" }), RangeError);
