import assert from "node:assert/strict";
import { complete, modules, svg } from "../renderer/index.js";

for (const code of ["4006381333931", "9780306406157", "042100005264", "96385074", "00000000"]) {
  assert.equal(complete(code.slice(0, -1)), code);
  assert.throws(() => modules(code.slice(0, -1) + (Number(code.at(-1)) + 1) % 10), RangeError);
  const bits = modules(code);
  assert.equal(bits.length, code.length === 8 ? 67 : 95);
  const bars = svg(code);
  const raster = Array(bits.length + 24).fill("0");
  for (const [, x, width] of bars.matchAll(/M(\d+) 0h(\d+)v/g)) {
    raster.fill("1", +x, +x + +width);
  }
  assert.equal(raster.join(""), "0".repeat(12) + bits + "0".repeat(12));
}
// EAN-13 leading 4 selects odd, even, odd, odd, even, even.
assert.equal(modules("4006381333931"),
  "101" + "0001101" + "0100111" + "0101111" + "0111101" + "0001001" + "0110011" +
  "01010" + "1000010" + "1000010" + "1000010" + "1110100" + "1000010" + "1100110" + "101");
assert.equal(modules("96385074"),
  "1010001011010111101111010110111010101001110111001010001001011100101");
assert.equal(modules("042100005264"), modules("0042100005264"));
assert.match(svg("4006381333931", { scale: 2 }), /width="238" height="144"/);
for (const code of [12345678, "12", "1234a678", "1234567\n"]) assert.throws(() => modules(code), TypeError);
assert.throws(() => complete("12345678"), TypeError);
assert.throws(() => svg("96385074", { scale: '2" onload="' }), RangeError);
