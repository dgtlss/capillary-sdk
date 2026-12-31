# CSV

Parse and write delimited text with quoted fields and multiline records.

## Usage

```sh
./capillary add @capillary/csv --trust
```

```js
import { parse, stringify } from "./capillary-plugins/@capillary/csv/index.js";

const rows = parse('name,city\r\nAda,"London, UK"');
const text = stringify(rows, { delimiter: ";", newline: "\n" });
```

## Settings

No Capillary services, permissions or configuration are required.

Both functions accept a single-character `delimiter` (default comma). Quotes,
line breaks and the byte order mark are reserved. `parse` removes a leading
UTF-8 BOM character, preserves spaces, accepts LF, CR or CRLF, and returns
arrays of strings. Blank lines contain one empty field. Quoted fields use
doubled quotes. Malformed quoting throws a SyntaxError. Row widths can vary.

`stringify` uses CRLF by default and also accepts LF. Rows must have at least
one field. Use strings, finite numbers, booleans or null (empty text). The
writer preserves literal content including possible formulas. For untrusted
values going into spreadsheets, prefer explicit text cells in @capillary/excel.
The parser and writer work in memory.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` with Node 22 from this directory. On Node 26, run `node tests/test.mjs`.
