const sheetNS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageNS = "http://schemas.openxmlformats.org/package/2006";
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

function xml(text) {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(text)) {
    throw new RangeError("Invalid XML character");
  }
  return text.replace(/_x[0-9a-f]{4}_/ig, token => "_x005F_" + token.slice(1))
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("\r", "&#13;");
}

function column(n) {
  let name = "";
  while (n) {
    n--;
    name = String.fromCharCode(65 + n % 26) + name;
    n = Math.floor(n / 26);
  }
  return name;
}

function cell(value, address) {
  if (value == null) return "";
  const start = '<c r="' + address + '"';
  if (typeof value === "string") {
    if (value.length > 32767) throw new RangeError("Cell text too long at " + address);
    return start + ' t="inlineStr"><is><t xml:space="preserve">' + xml(value) + "</t></is></c>";
  }
  if (typeof value === "boolean") return start + ' t="b"><v>' + Number(value) + "</v></c>";
  if (Number.isFinite(value)) return start + ' t="n"><v>' + value + "</v></c>";
  throw new TypeError("Unsupported cell at " + address);
}

function worksheet(rows) {
  if (!Array.isArray(rows) || rows.length > 1048576) throw new RangeError("Invalid worksheet rows");
  const body = Array.from(rows, (row, i) => {
    if (!Array.isArray(row) || row.length > 16384) throw new RangeError("Invalid row " + (i + 1));
    const cells = row.map((value, j) => cell(value, column(j + 1) + (i + 1)));
    return '<row r="' + (i + 1) + '">' + cells.join("") + "</row>";
  });
  return '<worksheet xmlns="' + sheetNS + '"><sheetData>' + body.join("") + "</sheetData></worksheet>";
}

function relationships(links) {
  const body = links.map(({ type, target }, i) =>
    '<Relationship Id="rId' + (i + 1) + '" Type="' + office + "/" + type + '" Target="' + target + '"/>');
  return '<Relationships xmlns="' + packageNS + '/relationships">' + body.join("") + "</Relationships>";
}

export function xlsx(sheets) {
  if (!Array.isArray(sheets) || !sheets.length || sheets.length > 65530) {
    throw new RangeError("Expected one or more worksheets within classic ZIP limits");
  }
  const names = new Set();
  const links = [];
  const files = [];
  const types = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="' + mime + 'sheet.main+xml"/>'
  ];
  const entries = Array.from(sheets, ({ name, rows }, i) => {
    if (typeof name !== "string" || !name.trim() || name.length > 31 ||
        /[\\/?*:\[\]\t\r\n]|^'|'$/.test(name) || /^history$/i.test(name)) {
      throw new RangeError("Invalid worksheet name");
    }
    const key = name.normalize("NFC").toUpperCase();
    if (names.has(key)) throw new RangeError("Duplicate worksheet name");
    names.add(key);

    const id = i + 1;
    const target = "worksheets/sheet" + id + ".xml";
    links.push({ type: "worksheet", target });
    files.push({ name: "xl/" + target, data: worksheet(rows) });
    types.push('<Override PartName="/xl/' + target + '" ContentType="' + mime + 'worksheet+xml"/>');
    return '<sheet name="' + xml(name) + '" sheetId="' + id + '" r:id="rId' + id + '"/>';
  });

  return archive([
    { name: "[Content_Types].xml", data: '<Types xmlns="' + packageNS + '/content-types">' +
      types.join("") + "</Types>" },
    { name: "_rels/.rels", data: relationships([{ type: "officeDocument", target: "xl/workbook.xml" }]) },
    { name: "xl/workbook.xml", data: '<workbook xmlns="' + sheetNS + '" xmlns:r="' + office +
      '"><sheets>' + entries.join("") + "</sheets></workbook>" },
    { name: "xl/_rels/workbook.xml.rels", data: relationships(links) },
    ...files
  ]);
}

// Local copy of the @capillary/zip writer keeps this renderer standalone.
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
