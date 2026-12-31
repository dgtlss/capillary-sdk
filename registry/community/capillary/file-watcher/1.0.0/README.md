# File Watcher

For the Capillary web renderer on macOS and Windows.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/file-watcher ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { watchText } from "./capillary-plugins/@capillary/file-watcher/index.js";

const stop = await watchText("drafts/today.txt", ({ text }) => {
  const preview = document.querySelector("#preview");
  if (preview) preview.textContent = text ?? "File removed";
}, {
  interval: 500,
  onError: error => console.error("Watch stopped", error),
});
window.addEventListener("pagehide", stop, { once: true });
```

## Settings and permissions

Merge `{"services":{"fs":true}}` into `capillary.json` and set `permissions: [.FileSystem]` on the trusted window in `src/main.blood`. This allows reading and writing throughout the app's Files directory. Installation leaves these settings unchanged.

Pass a slash-separated file path relative to the app's Files directory. The bridge polls one modification time every 1,000 ms by default. Use an integer interval from 100 to 2,147,483,647 ms. There is no initial callback. To display the initial value, use `await capillary.fs.read("drafts/today.txt")` separately.

The handler receives `{ path, modified, text }`. The modification time is in Unix milliseconds or null after deletion. Text is the current UTF-8 contents up to 1 MiB, or null if the file is missing at read time. A file can change again between polling and reading. Intermediate writes and writes with unchanged timestamps can be missed.

Setup errors reject `watchText`. Later polling, read or handler failures stop the watcher and reach `onError` (default `console.error`). Call `stop()` to cancel polling and suppress delivery from a pending read. A handler already running can finish.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
