# Tray

For the Capillary web renderer on macOS and Windows.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/tray ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { onTray } from "./capillary-plugins/@capillary/tray/index.js";

const stop = onTray({ search: () => document.querySelector("#search")?.focus() });
window.addEventListener("pagehide", stop, { once: true });
```

## Settings and permissions

Merge `{"desktop":{"tray":{"title":"Notes","items":["search"]}}}` into `capillary.json`. In `src/main.blood`, include this field in the `capillary.App` returned by `configure`.

```blood
menu: [capillary.MenuItem { id: "search", label: "Search notes" }]
```

Forward this ID in `handle` before any other menu handling.

```blood
if req.kind == .Menu && req.name == "search" {
    ui.emit("main", "tray", req.name)
    return capillary.empty()
}
```

Tray is an app-wide feature. No service or window permission is required. Installation leaves the menu, manifest and event forwarding to the app.

The example expects a search input with ID `search` in a ready main window. The same ID can come from the application menu. Unlisted IDs are ignored. Calling `stop()` removes the renderer listener. To keep the tray active when all windows close, set `quit_on_last_close: false` and handle actions in Blood while the page is unavailable.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
