# Moving an Electron app to Capillary

Run the [guided assistant](migrate.md#guided-migration) to inventory the app and generate a separate project. Start with one window and one request. Keep the browser-compatible parts of your UI. Move the main process state and handlers into Blood, then replace preload calls with the injected `capillary` API. Capillary does not implement Electron's JavaScript modules or run Node in the packaged app.

| In Electron | In Capillary |
| --- | --- |
| `app.whenReady()` | Declare windows in `configure()`. Use `.Started` for runtime initialization and `.Ready` for each loaded document |
| `new BrowserWindow()`, `loadFile()` | Declare a `capillary.Window` with an id, local HTML page and dimensions. Use `ui.open(id)` for a hidden or closed window |
| Preload and `contextBridge` | List app commands and native permissions on each window. The host installs a frozen API before page scripts run |
| `ipcMain.handle()` and `ipcRenderer.invoke()` | Handle an `.Invoke` in Blood. Call `await capillary.invoke(name, payload)` with a JSON value |
| `webContents.send()` and `ipcRenderer.on()` | Use `ui.emit(window, name, value)` and `capillary.on(name, handler)`. Call the returned function to unsubscribe |
| Application menu and accelerators | Declare `capillary.MenuItem` entries. Receive their ids as `.Menu` requests |
| `dialog`, `clipboard`, app preferences | Grant individual [desktop operations](renderer.md#desktop-operations) to the windows that need them |
| Tray, global shortcuts, native file associations | Declare [macOS](desktop-mac.md) and [Windows](desktop-windows.md) desktop integrations, then handle menu actions or activations in Blood |
| Node filesystem, key storage and SQL packages | Enable scoped [plugins](plugins.md) and grant them to individual windows |
| Child processes and network requests | Use [background work](renderer.md#background-work) with named helpers and HTTPS host lists |
| Bundler output | Set `frontend` to the directory containing the compiled UI. See the [Vite guide](frontends.md) |
| Application packaging | Run `capillary package` on the target operating system |
| `autoUpdater` and update IPC | [Configure updates once](updates.md) with `capillary updates URL`. Native platform tools manage checks and installation for signed releases |

## Use the compatibility module

```sh
capillary migrate electron ./MyApp --compat -o ./MyPort
```

This includes `web/electron-compat.mjs` in the output. Import it explicitly from a local ES module. For example, in `web/main.js` loaded by a `<script type="module" src="main.js"></script>` tag, use the following pattern after implementing and granting the example’s `read` command.

```js
import { app, ipcRenderer } from "./electron-compat.mjs";

document.title = app.getName() + " " + app.getVersion();
const changed = (_event, value) => { document.querySelector("output").value = value; };
ipcRenderer.on("changed", changed);
const value = await ipcRenderer.invoke("read");
document.querySelector("output").value = value;
window.addEventListener("pagehide", () => ipcRenderer.off("changed", changed));
```

| Export | Supported behavior |
| --- | --- |
| `app` | Synchronous `getName()` and `getVersion()` from the current app metadata |
| `ipcRenderer.invoke` | One app command and zero or one JSON payload. Pack multiple values into an object. The command must already be granted on the window. |
| `ipcRenderer.on`, `once`, `off`, `removeListener`, `removeAllListeners` | Listeners receive a frozen empty event object and one payload. Removal affects only subscriptions made through this module. |
| `clipboard.readText()`, `clipboard.writeText(text)` | **Await both calls.** Only the system clipboard is supported. Grant `.ClipboardRead` or `.ClipboardWrite` as needed. |
| `dialog.showMessageBox({ title, message, buttons })` | Requires `.Message`. Use the default OK button or an action followed by Cancel. The promise resolves to `{ response, checkboxChecked: false }`. |

The module delegates to the existing window bridge. It adds no permissions or command grants and leaves Electron imports for manual replacement where the [direct conversion](migrate.md#which-electron-renderer-calls-change) could not handle them. Review every call that used synchronous results. Port main-process code, Node imports, `send`, sender metadata, path-returning dialogs and unsupported options explicitly.

## Port a counter command

Suppose a preload method used to call `ipcRenderer.invoke("counter.set", value)`. The main process checked the value, updated the count and sent a change event. Add that behavior to the [counter](../templates/basic).

```sh
capillary new Tally --id dev.example.tally
cd Tally
```

In `src/main.blood`, replace the window's `commands` line with this one.

```blood
commands: ["read", "change", "reset", "counter.set"]
```

In the same file, insert this branch just before the `"reset"` branch in `match req.name`.

```blood
"counter.set" => {
    let value = req.decode<i64>()?
    if value < -999999 || value > 999999 {
        return capillary.error("range", "Use at most six digits.")
    }
    state.count = value
}
```

The existing code after the match broadcasts `changed` and returns the new count. The counter has just one window. For private data in a multi-window app, send an event only to the intended recipient with `ui.emit(req.window, "changed", state.count)`. The host supplies `req.window`.

In `web/index.html`, add a button immediately after the Reset button.

```html
<button id="preset">Set to 42</button>
```

Append this to `web/main.js`. The starter's `run` helper awaits `capillary.invoke`, displays the result and handles errors. The existing event listener also updates the display when a native menu command changes the count.

```js
document.querySelector("#preset").onclick = () => run("counter.set", 42);
```

Run `capillary inspect` to see the fourth command in the main window. Run `capillary dev`, choose **Set to 42**, then use **Actions → Reset Count** to return to zero.

## Test the port

Save the following as `tests/preset.js`. This test checks the actual button, the event from Blood, the error code for a rejected value and the state after rejection.

```js
let observed;
const off = capillary.on("changed", value => { observed = value; });
document.querySelector("#preset").click();
const output = document.querySelector("output");
for (let i = 0; i < 200 && (observed !== 42 || output.value !== "42"); i++) {
  await new Promise(resolve => setTimeout(resolve, 10));
}
off();
if (observed !== 42 || output.value !== "42") throw new Error("Preset did not reach the page");
const code = await capillary.invoke("counter.set", 1000000).then(() => "allowed", e => e.code);
const count = await capillary.invoke("read");
if (code !== "range" || count !== 42) throw new Error("Range check failed");
return { count, code };
```

```sh
capillary test
capillary smoke --script tests/preset.js
capillary package
```

## Check dependencies before moving more windows

- A renderer can call every command granted to it. Check the input again in Blood. Keep filesystem and process decisions out of the page. If a command has no grant, the caller receives `forbidden` before the handler runs.
- Replace Node imports and native add-ons individually. Use [Blood services](blood.md#native-blood-services) for trusted native work. Long-running handlers block later requests on the same worker.
- The system webview uses WebKit on macOS and Linux and Microsoft Edge WebView2 on [Windows](windows.md). Exercise browser APIs and layout on each target. Local modules and hash routing work. Remote page loads, arbitrary network requests, inline scripts and frames are blocked by default.
- Move one window at a time and use `capillary smoke --window id` with a window-specific test. See [Ink](../examples/ink) for a second window that can update a comparison without access to the clipboard, stored data or file dialogs.
