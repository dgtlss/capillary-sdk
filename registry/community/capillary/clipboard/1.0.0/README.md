# Clipboard

For the Capillary web renderer on macOS, Windows and Linux.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/clipboard ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { clipboard } from "./capillary-plugins/@capillary/clipboard/index.js";

const board = clipboard();
export async function copySelection(labels) {
  await board.copyLines(labels);
}
export async function pasteSelection() {
  return (await board.pasteLines()) ?? [];
}
export async function copyPoint(x, y) {
  await board.copyJSON({ x, y });
}
```

## Settings and permissions

No service or desktop setting is needed in `capillary.json`. Set `permissions: [.ClipboardRead, .ClipboardWrite]` on a trusted window in `src/main.blood` for the full example. Copying needs only `.ClipboardWrite` and pasting needs only `.ClipboardRead`. Installation grants neither. Call these functions from explicit user actions.

The system clipboard is shared with other applications. Avoid copying secrets. Treat pasted text as untrusted input.

`copyLines` requires a nonempty array of strings without CR, LF or NUL. It joins them with LF. `pasteLines` accepts CR, LF and CRLF and preserves empty lines. `copyJSON` writes plain JSON text. `await board.pasteJSON()` parses it and rejects malformed text with a SyntaxError. Both paste methods return `undefined` when the clipboard has no text. JSON null stays `null`.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
