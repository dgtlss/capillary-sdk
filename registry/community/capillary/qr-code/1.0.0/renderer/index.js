// QR Model 2, level L. Versions 1–5 have a single Reed-Solomon block.
const dataSizes = [19, 34, 55, 80, 108];
const checkSizes = [7, 10, 15, 20, 26];

function multiply(x, y) {
  let product = 0;
  while (y) {
    if (y & 1) product ^= x;
    y >>>= 1;
    x <<= 1;
    if (x & 256) x ^= 0x11d;
  }
  return product;
}

function remainder(data, count) {
  // Build the divisor from roots 1, 2, 4, ... in GF(256), highest degree first.
  const divisor = [1];
  let root = 1;
  for (let i = 0; i < count; i++) {
    divisor.push(0);
    for (let j = divisor.length - 1; j > 0; j--) {
      divisor[j] ^= multiply(divisor[j - 1], root);
    }
    root = multiply(root, 2);
  }
  const block = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    for (let j = 1; j <= count; j++) {
      block[i + j] ^= multiply(block[i], divisor[j]);
    }
  }
  return block.slice(data.length);
}

function encode(text) {
  if (typeof text !== "string" || /[\ud800-\udfff]/u.test(text)) {
    throw new TypeError("Expected Unicode text");
  }
  if (text.length > 106) throw new RangeError("Text exceeds QR capacity");
  const payload = new TextEncoder().encode(text);
  const utf8 = payload.length !== text.length;
  const bits = [];
  function write(value, width) {
    for (let i = width - 1; i >= 0; i--) bits.push((value >> i) & 1);
  }
  if (utf8) {
    write(7, 4); // ECI
    write(26, 8); // UTF-8
  }
  write(4, 4); // Byte mode
  write(payload.length, 8);
  for (const byte of payload) write(byte, 8);

  const index = dataSizes.findIndex(n => n * 8 >= bits.length);
  if (index < 0) throw new RangeError("Text exceeds QR capacity");
  const capacity = dataSizes[index] * 8;
  write(0, Math.min(4, capacity - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let i = 0; bits.length < capacity; i++) write(i % 2 ? 0x11 : 0xec, 8);

  const data = [];
  for (let i = 0; i < capacity; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((n, bit) => 2 * n + bit, 0));
  }
  for (const byte of remainder(data, checkSizes[index])) write(byte, 8);
  return { size: 21 + 4 * index, bits };
}

const masks = [
  (x, y) => (x + y) % 2,
  (x, y) => y % 2,
  (x, y) => x % 3,
  (x, y) => (x + y) % 3,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2,
  (x, y) => x * y % 2 + x * y % 3,
  (x, y) => (x * y % 2 + x * y % 3) % 2,
  (x, y) => ((x + y) % 2 + x * y % 3) % 2
];

function draw({ size, bits }, mask) {
  const grid = Array.from({ length: size }, () => Array(size).fill(null));
  for (let i = 0; i < size; i++) grid[6][i] = grid[i][6] = i % 2 === 0;

  function target(cx, cy, radius) {
    for (let y = Math.max(0, cy - radius); y <= Math.min(size - 1, cy + radius); y++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(size - 1, cx + radius); x++) {
        const r = Math.max(Math.abs(x - cx), Math.abs(y - cy));
        grid[y][x] = radius === 4 ? r < 2 || r === 3 : r !== 1;
      }
    }
  }
  target(3, 3, 4);
  target(size - 4, 3, 4);
  target(3, size - 4, 4);
  if (size > 21) target(size - 7, size - 7, 2);

  // Encode the level and mask using BCH(15,5), then place both copies.
  const header = (8 | mask) << 10;
  let check = header;
  for (let i = 14; i >= 10; i--) {
    if (check & (1 << i)) check ^= 0x537 << (i - 10);
  }
  const format = (header | check) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const bit = Boolean(format & (1 << i));
    if (i < 8) grid[i < 6 ? i : i + 1][8] = bit;
    else grid[8][i === 8 ? 7 : 14 - i] = bit;
    if (i < 8) grid[8][size - 1 - i] = bit;
    else grid[size + i - 15][8] = bit;
  }
  grid[size - 8][8] = true;

  // Sweep pairs of columns, skipping all fixed modules. Remainder bits are zero.
  let pos = 0;
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let row = 0; row < size; row++) {
      const y = up ? size - 1 - row : row;
      for (let x = right; x > right - 2; x--) {
        if (grid[y][x] === null) {
          grid[y][x] = Boolean(bits[pos++]) !== (masks[mask](x, y) === 0);
        }
      }
    }
    up = !up;
  }
  return grid;
}

function penalty(grid) {
  const size = grid.length;
  let score = 0;
  let dark = 0;
  function scan(line) {
    const pattern = line.map(Number).join("");
    for (const run of pattern.matchAll(/0{5,}|1{5,}/g)) score += run[0].length - 2;
    for (let i = 0; i <= size - 11; i++) {
      const part = pattern.slice(i, i + 11);
      if (part === "10111010000" || part === "00001011101") score += 40;
    }
  }
  for (let y = 0; y < size; y++) {
    scan(grid[y]);
    scan(grid.map(row => row[y]));
    for (let x = 0; x < size; x++) {
      const bit = grid[y][x];
      if (bit) dark++;
      if (x && y && grid[y - 1][x] === bit && grid[y][x - 1] === bit &&
          grid[y - 1][x - 1] === bit) score += 3;
    }
  }
  return score + 10 * Math.floor(Math.abs(20 * dark / (size * size) - 10));
}

export function matrix(text, { mask } = {}) {
  const encoded = encode(text);
  if (mask !== undefined) {
    if (!Number.isInteger(mask) || mask < 0 || mask > 7) throw new RangeError("Invalid QR mask");
    return draw(encoded, mask);
  }
  let best;
  let lowest = Infinity;
  for (let i = 0; i < masks.length; i++) {
    const candidate = draw(encoded, i);
    const score = penalty(candidate);
    if (score < lowest) {
      best = candidate;
      lowest = score;
    }
  }
  return best;
}

export function svg(text, { scale = 6, mask } = {}) {
  if (!Number.isInteger(scale) || scale < 1 || scale > 32) throw new RangeError("Invalid scale");
  const grid = matrix(text, { mask });
  const size = grid.length + 8;
  let path = "";
  grid.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += "M" + (x + 4) + " " + (y + 4) + "h1v1h-1Z";
    });
  });
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + " " + size +
    '" width="' + size * scale + '" height="' + size * scale + '" shape-rendering="crispEdges">' +
    '<rect width="100%" height="100%" fill="white"/><path fill="black" d="' + path + '"/></svg>';
}
