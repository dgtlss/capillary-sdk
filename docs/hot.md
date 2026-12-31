# Hot updates in development

Run `capillary dev` in an app directory. Edit a linked stylesheet and the window keeps its DOM, form values, scroll position and JavaScript state. The old sheet stays in place until its replacement loads. Edits to HTML and ordinary scripts reload the page, preserving the running Blood process and its state.

Each window handles the same change independently. A window reloads if any file in a batch has no matching stylesheet or registered module handler. This includes stylesheets used only through CSS `@import`, images and other assets. Manifest edits restart the app. Compatible [live Blood edits](live-blood.md) keep the current session on macOS and Linux. Other Blood edits use restarts.

## Keep JavaScript state during an edit

Try the default Counter from `capillary create my-app`. Its `web/main.js` accepts updates to itself. Each successful import installs the new handlers, reads the existing Blood count and unsubscribes the previous event listener. Change the text displayed by `render` to try it without a page reload.

Use a stable entry module to own the state, event listeners and DOM. Put the function you want to edit in a separate ES module. For example, create a page with these two elements inside the body.

```html
<button id="count"></button>
<script type="module" src="./main.js"></script>
```

Put the label function in `label.js` beside the page.

```js
export function label(count) {
  return "Clicks so far " + count;
}
```

In `main.js`, register an update handler for that module.

```js
import { label } from "./label.js";

const button = document.querySelector("#count");
let count = 0;
let format = label;
function render() {
  button.textContent = format(count);
}
button.addEventListener("click", () => {
  count++;
  render();
});
render();

const stop = capillary.hot?.accept("./label.js", next => {
  format = next.label;
  render();
});
```

Click a few times, then change the wording in `label.js` and save. The new label uses the existing count. Edit `main.js` and the page starts over.

- Paths passed to `accept` resolve relative to the window's **page**. To resolve relative to a nested module, use `new URL("./label.js", import.meta.url).href`. Only local `.js` and `.mjs` modules are supported.
- Capillary imports a fresh version and passes its exports to your handler. The handler can return a promise. Call `stop?.()` to unsubscribe. Removing the last handler restores the usual reload for that module.
- Existing imports keep their original bindings. Update the code that uses the exports, as in `format = next.label` above. Top-level effects run on every import. Keep listener registration and long-lived resources in the stable entry module.
- For a bundled frontend, the watcher sees the emitted files in the configured frontend directory. It has no source dependency graph. See [frontend builds](frontends.md).

## Recover from errors

An overlay shows uncaught renderer errors, rejected promises, failed resource loads, hot update errors and failed rebuilds. Click **Dismiss** to continue inspecting the page. The terminal keeps the diagnostics. Fix the file and save again to retry. A syntax error during a hot import leaves the previous function in place. Changes already made by a handler before it throws cannot be rolled back.

The CLI publishes staged assets and signals its own child through a private pipe. No server is required. The webview loads local assets under the same content security policy as a packaged app. The overlay, update channel and `capillary.hot` API are absent in smoke tests and releases. Keep the optional chaining in shared code.

## Measure on your machine

Run `python3 tests/dev.py` from the SDK checkout. The test creates a temporary app, edits a module and stylesheet five times each, and prints median and maximum latency. Timing starts before writing each edit and ends when the host logs the module's new value or the computed CSS property. This includes filesystem polling, staging, webview execution and console delivery. It excludes startup and does not measure display presentation. The target for a small app is under 100 ms per edit. Larger frontend trees, external build steps and machine load affect the result.
