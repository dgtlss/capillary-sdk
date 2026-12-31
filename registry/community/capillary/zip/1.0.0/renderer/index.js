// Classic ZIP, method 0 (stored), UTF-8 filenames, fixed date 1980-01-01.
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let c = byte;
  for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  return c;
});

function crc32(data) {
  let c = 0xffffffff;
  for (const byte of data) c = (c >>> 8) ^ crcTable[(c ^ byte) & 255];
  return ~c >>> 0;
}

function archive(files) {
  let directory = 0;
  let size = 22;
  const encoder = new TextEncoder();
  const records = files.map(({ name, data }) => {
    const path = encoder.encode(name);
    if (path.length > 65535) throw new RangeError("ZIP name too long");
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    const offset = directory;
    directory += 30 + path.length + bytes.length;
    size += 76 + 2 * path.length + bytes.length;
    if (size >= 0xffffffff) throw new RangeError("Archive requires ZIP64");
    return { path, bytes, offset, crc: crc32(bytes) };
  });

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let pos = 0;
  function u16(value) { view.setUint16(pos, value, true); pos += 2; }
  function u32(value) { view.setUint32(pos, value, true); pos += 4; }
  function put(value) { out.set(value, pos); pos += value.length; }

  for (const central of [false, true]) {
    for (const { path, bytes, offset, crc } of records) {
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20);
      u16(0x0800);
      u16(0);
      u16(0);
      u16(33);
      u32(crc);
      u32(bytes.length);
      u32(bytes.length);
      u16(path.length);
      u16(0);
      if (central) {
        pos += 10; // Empty comment, disk number and attributes.
        u32(offset);
      }
      put(path);
      if (!central) put(bytes);
    }
  }
  const directorySize = pos - directory;
  u32(0x06054b50);
  u32(0);
  u16(records.length);
  u16(records.length);
  u32(directorySize);
  u32(directory);
  u16(0);
  return out;
}

function register(root, name) {
  if (typeof name !== "string" || /[\ud800-\udfff]/u.test(name)) {
    throw new TypeError("Expected a Unicode filename");
  }
  if (name.length > 65535) throw new RangeError("ZIP name too long");
  const parts = name.split("/");
  let folder = root;
  for (const [i, part] of parts.entries()) {
    if (!part || /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part)) {
      throw new RangeError("Invalid ZIP path");
    }
    const key = part.normalize("NFC").toUpperCase();
    const file = i === parts.length - 1;
    const existing = folder.get(key);
    if (existing === null || (file && existing)) throw new RangeError("Conflicting ZIP paths");
    if (file) folder.set(key, null);
    else {
      if (!existing) folder.set(key, new Map());
      folder = folder.get(key);
    }
  }
}

export function zip(files) {
  if (!Array.isArray(files)) throw new TypeError("Expected an array of files");
  if (files.length >= 65535) throw new RangeError("Too many files for classic ZIP");
  const root = new Map();
  return archive(Array.from(files, ({ name, data }) => {
    register(root, name);
    if (typeof data !== "string" && !(data instanceof Uint8Array)) {
      throw new TypeError("Expected text or a Uint8Array");
    }
    return { name, data };
  }));
}
