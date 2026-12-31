# Inspect and migrate an Electron project

Run the first command from the parent directory of your Electron app. It prints a plan and leaves the source tree untouched. The second command opts into writing a Capillary project.

```sh
capillary migrate electron ./MyApp
capillary migrate electron ./MyApp --output ./MyApp-Capillary
```

`-o` is short for `--output`. Choose a **new directory outside the source tree**. The command refuses existing destinations. It reads local files only. It never installs dependencies, runs npm scripts, starts Electron, evaluates JavaScript or fetches remote assets. You can analyze an app without Blood or Node installed.

## Read the plan

The report lists the selected window and page, proposed edits, work left to do, direct package dependencies, source locations for recognized imports and API calls, and the renderer files to copy. Conversion saves the same report as `MIGRATION.md` in the new project. Review the files before launching. A copied renderer still runs its own JavaScript when you start the app.

| Electron input | Generated project |
| --- | --- |
| `package.json` | A sanitized app name, local app id and three-part version in `capillary.json`. Verify the id before shipping. |
| First `BrowserWindow` in the main entry | One visible window in `src/main.blood` with supported literal `title`, `width`, `height`, `minWidth`, `minHeight` and `resizable` settings. Check dimensions in native content units. |
| `loadFile` with a literal path or simple `path.join(__dirname, ...)` or `path.resolve(__dirname, ...)` | The local HTML page under `web/`, preserving its project-relative path. With no load call the tool looks for conventional index pages. A remote, missing or unresolved page gets a placeholder. |
| Page resources | Local external scripts, relative module imports, linked stylesheets and common image, font and media references. Check other resources manually. Main and identified preload scripts stay out of the webview. |
| Recognized invokes | Only the corresponding command names on the window. **No native permissions** are granted. |
| A single matching `ipcMain.handle("ping", () => "pong")` | A constant string reply. Other recognized commands reject with `not_migrated` until you implement them in Blood. |

## Which renderer calls change

A standalone `const { ipcRenderer } = require("electron")` or `import { ipcRenderer } from "electron"` can be removed when every detected use is a supported invoke. A mixed binding stays in place for manual review. Calls need a literal command name and zero or one JSON payload. Pack several arguments into one object yourself. Names start with an ASCII letter, contain at most 64 letters, digits, dots, underscores or hyphens and cannot start with `cap.`.

The tool also follows a simple preload path from `webPreferences.preload`. For example, this preload exposes one method.

```js
contextBridge.exposeInMainWorld("api", {
  save: value => ipcRenderer.invoke("note.save", value)
});
```

In an external renderer script, `await window.api.save(note)` becomes `await capillary.invoke("note.save", note)`. Only arrow functions passing no argument or one unchanged parameter qualify. Move validation, transforms and privileged work into a [Blood handler](blood.md#decode-input-and-respond). A command grant allows the entire page to call the handler, so validate the caller's input again.

## Finish the port

1. Review `MIGRATION.md` and the generated source. Replace the placeholder if present. Move inline scripts into local files and provide a [browser build](frontends.md) for TypeScript or framework projects.
2. Port remaining handlers, event subscriptions, menus and additional windows using the [Electron guide](electron.md). Review the [renderer API](renderer.md) before adding any permissions.
3. From the new project, run `capillary inspect`, `capillary test` and `capillary smoke`. The default smoke checks page and bridge readiness. Add a `tests/smoke.js` that exercises a real interaction before packaging.

Static analysis is approximate. It scans JavaScript and TypeScript syntax without resolving scopes, aliases, computed properties, generated code or dependency graphs. It can miss calls or mistake unrelated identifiers for Electron APIs. It skips hidden entries, links, `node_modules`, `vendor`, `coverage`, `release`, `out` and `__pycache__`. Text inputs must be UTF-8 and at most 2 MiB each. Assets must fit the SDK's 32 MiB limit. No lockfiles, installed packages, user data, signing settings or native addons are migrated.

## Try the example from an SDK checkout

The [sample app](../tests/migrate/ping) includes a preload bridge and a button. Inspect the generated project, then use the [webview test](../tests/migrate/smoke.js) to verify the button receives `pong`, an unfinished command rejects and clipboard access remains forbidden.

```sh
./capillary migrate electron tests/migrate/ping -o build/PingPort
./capillary test build/PingPort
./capillary smoke build/PingPort --script tests/migrate/smoke.js
```
