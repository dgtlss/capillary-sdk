# Notifications

For the Capillary web renderer on macOS, Windows and Linux.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/notifications ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { notifier } from "./capillary-plugins/@capillary/notifications/index.js";

const notify = notifier();
await notify("Your export is ready");
await notify("Backup complete", "Daily backup");
```

## Settings and permissions

Merge `{"desktop":{"notifications":true}}` into `capillary.json`. Set `permissions: [.Notifications]` on the trusted window in `src/main.blood`. Installation leaves these settings unchanged.

The title defaults to the app name. Identical title and message pairs share one request while pending on the same notifier. After success or rejection, another call starts a fresh request.

Success acknowledges submission. System settings can suppress delivery. macOS may ask for permission. Windows can shorten titles beyond 63 UTF-16 code units and messages beyond 255. Linux requires desktop notification support and benefits from a matching installed desktop entry.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
