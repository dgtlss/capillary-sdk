# Migrate an Electron or Tauri app

Start in the parent directory of the app. By default these commands print a porting plan and leave the source tree untouched.

```sh
capillary migrate electron ./MyApp
capillary migrate tauri ./MyTauriApp
```

## Guided migration

```sh
capillary migrate electron ./MyApp --guided
capillary migrate tauri ./MyTauriApp -i -o ./MyPort
```

Use `-i`, `--interactive` or `--guided` to review the detected renderer and command names. Choose whether to copy that renderer or start with a placeholder and no commands. Check the app name and reverse-DNS id. Electron projects can include the [compatibility module](electron.md#use-the-compatibility-module). Enter a new output directory, or accept `-` to see only the plan. The final prompt defaults to leaving the filesystem unchanged.

For noninteractive conversion, specify a **new directory outside the source tree**. Existing destinations are refused.

```sh
capillary migrate electron ./MyApp --compat -o ./MyApp-Capillary
capillary migrate tauri ./MyTauriApp --output ./MyTauriApp-Capillary
```

The tool reads local files only. It never runs source code, package managers, Cargo, development servers or build hooks. It needs neither Blood nor Node to analyze or scaffold a project. Review copied JavaScript before launching the generated app.

## Read the plan

The command prints the report and saves it as `MIGRATION.md` when creating a project. Start with the selected window, local assets and converted command names. Match the remaining imports and dependencies to the permission suggestions, then work through the manual steps. **No native permissions are granted.** A dependency or declared capability may be unused. Review every proposed operation in the context of the calling window.

The size section counts the exact planned web file bytes, including any placeholder or compatibility module. It also shows a separate [desktop counter comparison](comparison-5.md#desktop-counter) from the SDK’s recorded Apple Silicon run when available. Each percentage is the change from the source framework to Capillary in that benchmark. A positive time delta means slower. The measurements include first reply, host and helper memory, serial IPC and installed bundle size. The counter used a different build and workload from your app. It cannot predict your savings. Measure both release apps on the same system with identical data, repeat the same user actions, and check latency as well as size.

## Electron inputs

| Electron input | Generated project |
| --- | --- |
| `package.json` | A sanitized app name, local app id and three-part version in `capillary.json`. Verify the id before shipping. |
| First `BrowserWindow` in the main entry | One visible window in `src/main.blood` with supported literal `title`, `width`, `height`, `minWidth`, `minHeight` and `resizable` settings. Check dimensions in native content units. |
| `loadFile` with a literal path or simple `path.join(__dirname, ...)` or `path.resolve(__dirname, ...)` | The local HTML page under `web/`, preserving its project-relative path. With no load call the tool looks for conventional index pages. A remote, missing or unresolved page gets a placeholder. |
| Page resources | Local external scripts, relative module imports, linked stylesheets and common image, font and media references. Check other resources manually. Main and identified preload scripts stay out of the webview. |
| Recognized invokes | Only the corresponding command names on the window. **No native permissions** are granted. |
| A single matching `ipcMain.handle("ping", () => "pong")` | A constant string reply. Other recognized commands reject with `not_migrated` until you implement them in Blood. |

### Which Electron renderer calls change

A standalone `const { ipcRenderer } = require("electron")` or `import { ipcRenderer } from "electron"` can be removed when every detected use is a supported invoke. A mixed binding stays in place for manual review. Calls need a literal command name and zero or one JSON payload. Pack several arguments into one object yourself. Names start with an ASCII letter, contain at most 64 letters, digits, dots, underscores or hyphens and cannot start with `cap.`.

The tool also follows a simple preload path from `webPreferences.preload`. For example, this preload exposes one method.

```js
contextBridge.exposeInMainWorld("api", {
  save: value => ipcRenderer.invoke("note.save", value)
});
```

In an external renderer script, `await window.api.save(note)` becomes `await capillary.invoke("note.save", note)`. Only arrow functions passing no argument or one unchanged parameter qualify. Move validation, transforms and privileged work into a [Blood handler](blood.md#decode-input-and-respond). A command grant allows the entire page to call the handler, so validate the caller's input again.

## Tauri inputs

Pass the project root containing `src-tauri/tauri.conf.json`, so a relative `../dist` stays inside the scanned tree. A root-level `tauri.conf.json` is also supported. The assistant reads JSON configurations for Tauri 1 and 2. It reports direct package dependencies, common Cargo dependency tables, Rust command declarations, plugin use, frontend calls, v1 allowlists and v2 JSON capability files and inline permissions. Review platform overrides, TOML or JSON5 capability files, plugin defaults, command registration, scope rules and active capability selection manually.

| Tauri input | Generated project |
| --- | --- |
| Product metadata and first configured window | A local id, supported title, whole-number dimensions and resizable flag. Other windows and settings need review. |
| `build.frontendDist` or v1 `build.distDir` | The local browser build becomes the web root. The first window’s relative HTML `url` defaults to `index.html`. Missing, outside, remote or unsupported pages produce a placeholder. |
| External JavaScript using a sole `import { invoke }` from `@tauri-apps/api/core` or `@tauri-apps/api/tauri` | Rewrites simple calls with a literal app command and at most one payload. Mixed, ambiguous and dynamic uses need review. Direct `window.__TAURI__.core.invoke` and v1 `window.__TAURI__.tauri.invoke` calls are also recognized. |
| Rust commands, hooks and plugins | Only converted renderer calls receive app command grants and rejecting Blood stubs. Rust code, native grants, scopes, build hooks and sidecars stay out of the scaffold. |

For example, a browser module might import `invoke` and call `await invoke("save", { text })`. The converted call is `await capillary.invoke("save", { text })`. In `src/main.blood`, replace the `not_migrated` branch with a [typed handler](blood.md#decode-input-and-respond) that validates the object and returns a reply. Check the exact JSON keys, especially where Rust used `rename_all`. Replace event listeners with `capillary.on`, which passes the payload directly and returns an unsubscribe function.

## Finish the port

1. Review `MIGRATION.md` and the generated source. Replace the placeholder if present. Move inline scripts into local files and provide a [browser build](frontends.md) for TypeScript or framework projects.
2. Port remaining handlers, event subscriptions, menus and additional windows using the [Electron guide](electron.md) or the Tauri mapping above. Review the [renderer API](renderer.md) before adding any permissions.
3. From the new project, run `capillary inspect`, `capillary test` and `capillary smoke`. The default smoke checks page and bridge readiness. Add a `tests/smoke.js` that exercises a real interaction before packaging.

Static analysis is approximate. It scans JavaScript, TypeScript and common Rust patterns without resolving scopes, aliases, computed properties, generated code or dependency graphs. It can miss calls or mistake unrelated identifiers for Electron APIs. It skips hidden entries, links, `node_modules`, `vendor`, `coverage`, `release`, `out`, `target` and `__pycache__`. Text inputs must be UTF-8 and at most 2 MiB each. Assets must fit the SDK's 32 MiB limit. No lockfiles, installed packages, user data, signing settings or native addons are migrated.

## Try the example from an SDK checkout

The [sample app](../tests/migrate/ping) includes a preload bridge and a button. Inspect the generated project, then use the [webview test](../tests/migrate/smoke.js) to verify the button receives `pong`, an unfinished command rejects and clipboard access remains forbidden.

```sh
./capillary migrate electron tests/migrate/ping -o build/PingPort
./capillary test build/PingPort
./capillary smoke build/PingPort --script tests/migrate/smoke.js
```
