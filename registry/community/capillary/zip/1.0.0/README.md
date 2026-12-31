# ZIP

Create uncompressed ZIP archives from text and binary files in memory.

## Usage

```sh
./capillary add @capillary/zip --trust
```

```js
import { zip } from "./capillary-plugins/@capillary/zip/index.js";

const bytes = zip([
  { name: "notes/hello.txt", data: "Hello" },
  { name: "sample.bin", data: new Uint8Array([0, 255]) }
]);
const blob = new Blob([bytes], { type: "application/zip" });
```

## Settings

No Capillary services, permissions or configuration are required.

Pass an array of files in the desired order. Each name must be a relative
path with forward slashes. Use portable names. Empty components, traversal,
Windows device names, unsupported characters, case-insensitive duplicates
and file/directory conflicts are rejected. Text uses UTF-8.

`zip` returns a Uint8Array. The output has a fixed timestamp and uses the
stored method. There is no compression, encryption, extraction, streaming
or ZIP64 support. Keep inputs small enough to fit in memory. Classic ZIP
limits here are 65,534 files, 65,535 bytes per path and under 4,294,967,295
bytes total. The interoperability test also uses Python 3's standard library.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` with Node 22 from this directory. On Node 26, run `node tests/test.mjs`.
