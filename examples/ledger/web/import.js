// Only the four explorer fields cross the bridge. Blood validates the signed
// decimal strings and converts them to pence before replacing the table.
function transactionsCSV(text) {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length > 256 * 1024) throw Error("Choose a CSV file up to 256 KiB.");
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw Error("Remove control characters from the file.");
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n?|\n|$)/y;
  let at = text.startsWith("\uFEFF") ? 1 : 0;
  function record(number) {
    const values = [];
    while (true) {
      field.lastIndex = at;
      const match = field.exec(text);
      if (!match) throw Error("Check the quotation marks in record " + number + ".");
      if (values.length === 32) throw Error("Keep at most 32 columns.");
      values.push((match[2] ?? match[1].replaceAll('""', '"')).trim());
      at = field.lastIndex;
      if (match[3] !== ",") return values;
    }
  }
  const headers = record(1).map(name => name.toLowerCase());
  function column(...names) {
    const matches = headers.flatMap((name, i) => names.includes(name) ? [i] : []);
    if (matches.length > 1) throw Error("Use only one " + names[0] + " column.");
    return matches[0];
  }
  const memo = column("description", "memo"), amount = column("amount", "amount (gbp)");
  const date = column("date"), status = column("status");
  if (memo === undefined || amount === undefined) throw Error("Include Description and Amount columns in the first row.");
  const rows = [];
  while (at < text.length) {
    const number = rows.length + 2;
    const values = record(number);
    if (values.length === 1 && !values[0]) continue;
    if (values.length !== headers.length) throw Error("Check the number of columns in record " + number + ".");
    if (values[date] && !Ledger.validDate(values[date])) throw Error("Use YYYY-MM-DD for the date in record " + number + ".");
    if (rows.length === 7500) throw Error("Choose a file with up to 7,500 transactions.");
    rows.push({
      memo: values[memo], amount: values[amount], date: values[date] || "",
      status: values[status]?.toLowerCase() || "completed",
    });
  }
  if (!rows.length) throw Error("Include at least one transaction after the header.");
  return rows;
}
