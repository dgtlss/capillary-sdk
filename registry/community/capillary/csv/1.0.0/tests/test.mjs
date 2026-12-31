import assert from "node:assert/strict";
import { parse, stringify } from "../renderer/index.js";

assert.deepEqual(parse(""), []);
assert.deepEqual(parse("\ufeffa,b\r\nx,y\r,,\n\n"), [["a", "b"], ["x", "y"], ["", "", ""], [""]]);
assert.deepEqual(parse('a,"b""c","d\r\ne",'), [["a", 'b"c', "d\r\ne", ""]]);
assert.equal(stringify([[null, 3, true], ["a,b", '"', "a\nb"]]), '"",3,true\r\n"a,b","""","a\nb"');
assert.equal(stringify([["x;y"], ["z"]], { delimiter: ";", newline: "\n" }), '"x;y"\nz');
for (const delimiter of [",", ";", "\t"]) {
  const values = ["", "\ufeffa", " a ", 'a"b', "x\ry", "\r\n", delimiter, "東京", "=A1"];
  const rows = values.flatMap(x => [[x], ...values.map(y => [x, y])]);
  assert.deepEqual(parse(stringify(rows, { delimiter }), { delimiter }), rows);
}
for (const value of ['"a', 'a"b', '"a" ', 'x,"a""']) assert.throws(() => parse(value), SyntaxError);
for (const delimiter of ["", "xx", "\r", '"']) assert.throws(() => parse("x", { delimiter }), TypeError);
for (const row of [[], [NaN], [{}], [undefined]]) assert.throws(() => stringify([row]), TypeError);
assert.throws(() => stringify([], { newline: "n" }), TypeError);
