# Barcode

Validate retail check digits and generate EAN-13, EAN-8 and UPC-A barcodes as SVG.

## Usage

```sh
./capillary add @capillary/barcode --trust
```

```js
import { complete, modules, svg } from "./capillary-plugins/@capillary/barcode/index.js";

const code = complete("400638133393"); // "4006381333931"
const bits = modules(code);
const image = svg(code, { scale: 3 });
```

## Settings

No Capillary services, permissions or configuration are required.

Use digit strings so leading zeros survive. `complete` appends a check
digit to 7, 11 or 12 digits for EAN-8, UPC-A or EAN-13 respectively.
`modules` and `svg` take a full 8, 12 or 13 digit code and verify its
check digit. UPC-A uses the equivalent leading-zero EAN-13 encoding.
`modules` returns the bit string without quiet zones (1 means black).

`svg` returns a black-on-white symbol with 12-module side margins.
The integer `scale` (1–32, default 3) sets pixels per module. No scanner,
text label, add-on symbols or print certification is included. Validate
physical labels with the equipment and standards for your application.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` with Node 22 from this directory. On Node 26, run `node tests/test.mjs`.
