# QR Code

Generate small QR Code matrices and SVGs for text and URLs.

## Usage

```sh
./capillary add @capillary/qr-code --trust
```

```js
import { matrix, svg } from "./capillary-plugins/@capillary/qr-code/index.js";

const image = svg("https://example.com/", { scale: 8 });
const rows = matrix("Hello");
```

## Settings

No Capillary services, permissions or configuration are required.

Encode Unicode text as QR Model 2 in byte mode. The encoder chooses the
smallest supported version (1–5) at error correction level L. Capacity is
106 ASCII bytes or 105 UTF-8 bytes when non-ASCII text requires a UTF-8
ECI header. Longer inputs and unpaired surrogates throw.

`matrix` returns rows of booleans (true is black) without a quiet zone.
`svg` returns a black-on-white SVG string with a four-module quiet zone.
The integer `scale` (1–32, default 6) sets pixels per module. Both functions
select a mask automatically unless `mask` (0–7) is supplied. This plugin
only generates symbols. It has no scanner or camera access.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` with Node 22 from this directory. On Node 26, run `node tests/test.mjs`.
