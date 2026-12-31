# PDF

Generate a paginated plain-text PDF 1.4 document with a fixed-width Courier font.

## Usage

```sh
./capillary add @capillary/pdf --trust
```

```js
import { createPdfAsync } from "./capillary-plugins/@capillary/pdf/index.js";

const bytes = await createPdfAsync("Inventory\n12 cartons\fShipping\nDock 3", {
    paper: "Letter", fontSize: 12, margin: 54
});
const documentBlob = new Blob([bytes], { type: "application/pdf" });
```

## Settings

No Capillary services or permissions are required. Choose `paper` as `"A4"` (default) or `"Letter"`. `fontSize` accepts integer points from 6 to 36 (default 11). `margin` applies to all four sides and accepts integer points from 0 to 200 (default 48). The result is a `Uint8Array`.

## Limitations

Input supports printable ASCII, CR, LF, CRLF, tabs (four spaces) and form feeds (page breaks). Unsupported characters throw. Long lines wrap at the column boundary, including within words. Blank lines consume space. The generator accepts up to 500,000 input characters and 500 output pages. It uses a standard PDF font and has no HTML, graphics, PDF reading or editing support.

`createPdfAsync` uses a new module Web Worker for each call and transfers the result buffer back. It rejects if the host cannot load the worker. Use `createPdf` for synchronous processing with the same inputs and result shape.

## Tests

From this directory run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 26 use `node tests/test.mjs`.
