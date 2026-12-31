# Global Shortcuts

For the Capillary web renderer on macOS and Windows.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/global-shortcuts ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { onShortcut, shortcutLabel } from "./capillary-plugins/@capillary/global-shortcuts/index.js";

const hint = document.querySelector("#shortcut-hint");
if (hint) hint.textContent = shortcutLabel({ key: "i", shift: true });
const stop = onShortcut("inbox", () => {
  document.querySelector("#inbox")?.scrollIntoView();
});
window.addEventListener("pagehide", stop, { once: true });
```

## Settings and permissions

Merge this setting into `capillary.json`. The host registers the shortcut when the app starts. No service or window grant is needed. Installation leaves the shortcut and its routing to the app.

```json
{"desktop":{"shortcuts":[{"menu":"inbox","key":"i","shift":true,"background":true}]}}
```

In `src/main.blood`, include this field in the `capillary.App` returned by `configure`.

```blood
menu: [capillary.MenuItem { id: "inbox", label: "Show Inbox" }]
```

In `handle` with `fails { std.json.Bad }`, forward the chosen shortcut to the main window.

```blood
if req.kind == .Activated && req.name == "shortcut" {
    let id = req.decode<str>()?
    if id == "inbox" { ui.emit("main", "shortcut", id) }
    return capillary.empty()
}
```

With `background: true`, shortcuts arrive as activations and leave closed windows closed. This example needs a loaded main page. Handle work that must run without a page in Blood. Without the background flag, shortcuts share the regular `.Menu` route and need different forwarding.

Use a lowercase letter with optional Shift. The host adds Command and Option on macOS (physical ANSI key) or Ctrl and Alt on Windows. The label helper formats the configured keys. Another application may own the combination, in which case the host logs a warning. Calling `stop()` removes the renderer listener. To change the system registration, edit the manifest and rebuild.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
