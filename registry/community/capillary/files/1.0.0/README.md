# Files

For the Capillary web renderer on macOS and Windows.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/files ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { records } from "./capillary-plugins/@capillary/files/index.js";

const drafts = records("drafts");
await drafts.write("today", { body: "Meet at noon" });
console.log(await drafts.read("today"));
const stop = await drafts.watch("today", modified => {
  console.log(modified === null ? "Removed" : "Changed");
});
window.addEventListener("pagehide", stop, { once: true });
```

## Settings and permissions

Merge `{"services":{"fs":true}}` into `capillary.json` and set `permissions: [.FileSystem]` on the trusted window in `src/main.blood`. The grant covers the app's entire Files directory. Installation leaves both settings unchanged.

The example stores UTF-8 JSON in `Files/drafts/today.json`. Use 1–63 lowercase ASCII letters, digits, underscores or hyphens starting with a letter. Windows device names are reserved on both platforms. Keep files and encoded requests within 1 MiB. A missing record returns `undefined`, JSON null returns `null`, and malformed JSON rejects. Delete with `await drafts.remove("today")`.

The watcher polls once per second and supplies the modification time in milliseconds since the Unix epoch or null for deletion. It can miss intermediate changes. The initial read is separate. Call the returned function to stop polling.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
