// EAN left-hand odd parity digits. Complement for right-hand digits,
// then reverse those to obtain left-hand even parity digits.
const odd = [
  "0001101", "0011001", "0010011", "0111101", "0100011",
  "0110001", "0101111", "0111011", "0110111", "0001011"
];
const right = odd.map(bits => bits.replace(/[01]/g, bit => bit === "0" ? "1" : "0"));
const even = right.map(bits => [...bits].reverse().join(""));
const parity = [
  "OOOOOO", "OOEOEE", "OOEEOE", "OOEEEO", "OEOOEE",
  "OEEOOE", "OEEEOO", "OEOEOE", "OEOEEO", "OEEOEO"
];

function digits(value, lengths) {
  if (typeof value !== "string" || !lengths.includes(value.length) || /[^0-9]/.test(value)) {
    throw new TypeError("Expected a digit string of length " + lengths.join(", "));
  }
}

export function complete(body) {
  digits(body, [7, 11, 12]);
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    sum += Number(body[i]) * ((body.length - i) % 2 === 1 ? 3 : 1);
  }
  return body + (10 - sum % 10) % 10;
}

export function modules(code) {
  digits(code, [8, 12, 13]);
  if (complete(code.slice(0, -1)) !== code) throw new RangeError("Invalid check digit");
  if (code.length === 12) code = "0" + code;
  const pattern = code.length === 8 ? "OOOO" : parity[code[0]];
  const middle = code.length - pattern.length;
  let bits = "101";
  for (let i = 0; i < pattern.length; i++) {
    const table = pattern[i] === "O" ? odd : even;
    bits += table[code[middle - pattern.length + i]];
  }
  bits += "01010";
  for (const digit of code.slice(middle)) bits += right[digit];
  return bits + "101";
}

export function svg(code, { scale = 3 } = {}) {
  if (!Number.isInteger(scale) || scale < 1 || scale > 32) throw new RangeError("Invalid scale");
  const bits = modules(code);
  const width = bits.length + 24;
  const height = bits.length === 67 ? 56 : 72;
  let path = "";
  for (const bar of bits.matchAll(/1+/g)) {
    path += "M" + (12 + bar.index) + " 0h" + bar[0].length + "v" + height + "H" + (12 + bar.index) + "Z";
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + " " + height +
    '" width="' + width * scale + '" height="' + height * scale + '" shape-rendering="crispEdges">' +
    '<rect width="100%" height="100%" fill="white"/><path fill="black" d="' + path + '"/></svg>';
}
