function separator(delimiter) {
  if (typeof delimiter !== "string" || delimiter.length !== 1 ||
      /["\r\n\ufeff\ud800-\udfff]/.test(delimiter)) {
    throw new TypeError("Expected one delimiter character");
  }
  return delimiter;
}

export function parse(text, { delimiter = "," } = {}) {
  if (typeof text !== "string") throw new TypeError("Expected CSV text");
  separator(delimiter);
  const rows = [];
  let row = [];
  let i = text.startsWith("\ufeff") ? 1 : 0;
  while (i < text.length) {
    let field = "";
    if (text[i] === '"') {
      i++;
      for (;;) {
        const end = text.indexOf('"', i);
        if (end < 0) throw new SyntaxError("Unterminated quoted field");
        field += text.slice(i, end);
        i = end + 1;
        if (text[i] !== '"') break;
        field += '"';
        i++;
      }
    } else {
      const start = i;
      while (i < text.length && text[i] !== delimiter && !/["\r\n]/.test(text[i])) i++;
      field = text.slice(start, i);
    }
    row.push(field);
    if (text[i] === delimiter) {
      i++;
      if (i === text.length) row.push("");
    } else if (i < text.length) {
      if (text[i] !== "\r" && text[i] !== "\n") {
        throw new SyntaxError("Unexpected character at offset " + i);
      }
      if (text[i++] === "\r" && text[i] === "\n") i++;
      rows.push(row);
      row = [];
    }
  }
  if (row.length) rows.push(row);
  return rows;
}

export function stringify(rows, { delimiter = ",", newline = "\r\n" } = {}) {
  separator(delimiter);
  if (newline !== "\r\n" && newline !== "\n") throw new TypeError("Invalid newline");
  if (!Array.isArray(rows)) throw new TypeError("Expected an array of rows");

  function encode(value) {
    if (value !== null && typeof value !== "string" &&
        typeof value !== "boolean" && !Number.isFinite(value)) {
      throw new TypeError("Invalid field value");
    }
    const text = String(value ?? "");
    if (!text || text.includes(delimiter) || /["\r\n\ufeff]/.test(text)) {
      return '"' + text.replaceAll('"', '""') + '"';
    }
    return text;
  }

  return Array.from(rows, row => {
    if (!Array.isArray(row) || !row.length) throw new TypeError("Expected a nonempty row");
    return Array.from(row, encode).join(delimiter);
  }).join(newline);
}
