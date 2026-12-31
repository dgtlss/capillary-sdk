# Excel

Export rows of text, numbers and booleans to an Excel XLSX workbook.

## Usage

```sh
./capillary add @capillary/excel --trust
```

```js
import { xlsx } from "./capillary-plugins/@capillary/excel/index.js";

const bytes = xlsx([
  { name: "Sales", rows: [["Item", "Total"], ["Tea", 12.5]] },
  { name: "Status", rows: [["Paid", true]] }
]);
const blob = new Blob([bytes], {
  type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
});
```

## Settings

No Capillary services, permissions or configuration are required.

Supply one or more sheets in display order. Sheet names must be unique
ignoring case, up to 31 characters and valid for Excel. Rows contain strings,
finite numbers, booleans or blanks (null or undefined). Text cells preserve
spaces and are stored as literal inline strings, including values beginning
with `=`. Use strings for identifiers and values needing more than Excel's
15 significant digits. Invalid XML characters are rejected.

`xlsx` returns a Uint8Array for a .xlsx file. This is an in-memory writer
for modest exports with plain cells. It does not import files, set formats,
evaluate formulas or encode dates. Limits include 1,048,576 rows per sheet,
16,384 columns per row, 32,767 UTF-16 units per text cell and classic ZIP
sizes. The interoperability test uses Python 3's standard ZIP and XML readers.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` with Node 22 from this directory. On Node 26, run `node tests/test.mjs`.
