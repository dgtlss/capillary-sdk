# Renderer API

The 4.0 SDK offers [typed buffers](buffers.md), [parallel jobs](compute.md), [dataset views](dataset.md), [search indexes](search.md) and [graph canvases](scene.md). These methods are optional. Check the property before using it in a shared component. Native-only forms have no JavaScript renderer.

The native host installs `window.capillary` in the main document before page scripts run. Use ordinary local HTML, CSS and JavaScript. Load scripts and styles from separate files. The [counter UI](../templates/basic/web/main.js) needs no bundler or package manager. Include [capillary.d.ts](../renderer/capillary.d.ts) in a TypeScript project for editor support.

```js
const stop = capillary.on("changed", count => {
  document.querySelector("output").value = count;
});
try {
  const count = await capillary.invoke("change", 1);
  console.log(count);
} catch (error) {
  console.error(error.code, error.message);
}
stop();
```

`invoke(name, payload)` accepts a JSON value. Omitting the payload sends null. `on` and `once` return unsubscribe functions. Listeners run in registration order. Events are transient, so subscribe before loading initial state and query it again after a reload.

For [native controls](hybrid.md), ask Blood for initial state with a declared command and listen for subsequent changes with `capillary.on`. Native actions reach Blood first. Direct manipulation of native controls is available to the smoke driver only. In development, [`capillary.hot?.accept`](hot.md) can replace a local JavaScript module without discarding the page.

## Optional TypeScript contracts

`capillary new` combines the SDK declarations into one self-contained `capillary.d.ts` and writes it into your project. Include it in your TypeScript compilation. By default `invoke` accepts string names and you can write `await capillary.invoke<number>("read")` when the return type is known.

For editor completion and static checks, create a second declaration file named `commands.d.ts`. These declarations describe the counter.

```ts
export {};

declare global {
  interface CapillaryCommands {
    read(): number;
    change(step: 1 | -1): number;
    reset(): number;
  }
  interface CapillaryEvents {
    changed: number;
  }
}
```

Use a method signature for each app command. A method takes zero arguments or one JSON payload. Declare the unwrapped result type. For event names, the value is the payload type. Each map is optional. Once a map has members, only its declared names are accepted for that part of the API.

```ts
const off = capillary.on("changed", value => console.log(value.toFixed()));
const next = await capillary.invoke("change", 1);
console.log(next.toFixed());
off();
```

The [strict type tests](../tests/types/commands.ts) include object payloads, dotted names and examples of calls that the type checker must reject. Keep these declarations in sync with your Blood handler. They provide no runtime authority. Each window still needs its own grants, and Blood still validates every request. The desktop methods below remain available through their named APIs.

## Desktop operations

Declare the matching grant in the window’s [Blood configuration](blood.md). All functions below return promises. A denied call rejects with `code === "forbidden"`.

| Method | Permission | Result |
| --- | --- | --- |
| `window.setTitle(text)`, `window.minimize()`, `window.zoom()`, `window.close()` | `.Window` | Operates on the calling window only |
| `clipboard.readText()` | `.ClipboardRead` | String or null |
| `clipboard.writeText(text)` | `.ClipboardWrite` | Copies plain text |
| `dialog.message(title, message?)` | `.Message` | Acknowledge a native information panel, returns null |
| `dialog.confirm(title, message?, accept?)` | `.Message` | True for the named action, false on cancellation. The default action label is OK |
| `dialog.importFile()` | `.ImportFile` | Returns true on selection or null on cancel. Blood receives an activated event named `import` with a one-element path array. Validate the file in Blood and return only the needed data. See [Torrent](../examples/torrent/README.md). |
| `dialog.openText()` | `.OpenText` | User-selected `{name, text}` or null on cancel |
| `dialog.saveText(name, text)` | `.SaveText` | True if saved, false on cancel. Supply a suggested filename without directories |
| `store.get(key)` | `.Storage` | App-local JSON value, null if absent |
| `store.set(key, value)`, `store.remove(key)` | `.Storage` | Write up to 512 KiB of encoded JSON per key or remove it |

All method names in the table are relative to `capillary`. The synchronous `capillary.window.id` and `capillary.app` properties identify this view and the packaged app. App metadata includes `name`, `id`, `version` and `platform`. The platform is `"macos"`, `"linux"` or `"windows"`.

Use the store for preferences and small documents. It is shared by windows with the storage grant and is unencrypted. Use a dedicated secret store for credentials. The open and save APIs exchange text. They do not expose arbitrary filesystem paths.

A failed read, including malformed JSON on disk, rejects with `storage`. Reserve `null` for missing keys or a deliberately stored JSON null. Do not replace unreadable data with defaults. An oversized write rejects with `too_large` and leaves the old value intact. See [Ink’s recovery pattern](../examples/ink#handling-storage-failures).

Only one native dialog may be open per window. A second request rejects with `busy`. Keep the current document intact on cancellation and on errors. A selected file must contain UTF-8 text without NUL bytes and be at most 1 MiB. The total encoded request for a save, including its suggested name and JSON escaping, must fit within 1 MiB.

Use a short action label that states the consequence. Message panels accept plain text, with limits of 256 UTF-8 bytes for the title, 2,048 for the message and 64 for the action label. The title and action label must each fit on one line.

```js
const clear = await capillary.dialog.confirm(
  "Clear this script?", "This removes the entire text and cannot be undone.", "Clear Script"
);
if (clear) document.querySelector("textarea").value = "";
```

See [Pace](../examples/pace/web/main.js) for the full handler, including a revision check to protect edits made while a confirmation is pending.

## Errors

Catch `CapillaryError` and check its `code`. The framework reports `invalid_argument`, `too_large`, `forbidden`, `unknown_command`, `busy`, `transport` and native I/O errors. App-defined errors use the code passed to `capillary.error` in Blood. Preserve edits when an operation fails, and handle cancelled panels as normal results.

## Versioned settings

Use `.Storage` and a dedicated store key. All reads and writes for that key are serialized within the current document. For coordination between windows, make one Blood handler responsible for updates.

```ts
type Preferences = { theme: "light" | "dark"; zoom: number };
const prefs = capillary.settings<Preferences>("preferences", {
  version: 2,
  defaults: { theme: "light", zoom: 1 },
  migrations: {
    2: old => ({ theme: old === "dark" ? "dark" : "light", zoom: 1 })
  },
  validate: value => {
    const p = value as Preferences;
    return !!p && ["light", "dark"].includes(p.theme) && Number.isFinite(p.zoom);
  }
});
const saved = await prefs.update(p => ({ ...p, zoom: 1.25 }));
```

A missing key uses the current defaults. Existing records use the shape `{version, value}`. Migrations run in order by destination version. A missing migration, a future version, or failed validation rejects the operation and preserves the old record. Use `get()`, `set(value)`, `update(fn)` and `reset()`. A reset also checks the existing record. Keep callbacks independent of other operations on the same key to avoid waiting on their own result. Use `secure` for credentials.

## Optional native services

On macOS and Windows enable a [plugin](plugins.md) in the project and add its permission to each trusted window. See the [Mac](services-mac.md) and [Windows](services-windows.md) limits and storage locations. The [integration test](../tests/services/tests/smoke.js) exercises the complete bridge.

| Method | Permission | Result |
| --- | --- | --- |
| `sqlite.query(sql, params?)` | `.SQLite` | Rows from a single statement. Bind input as parameters |
| `secure.get(key)`, `secure.set(key, text)`, `secure.remove(key)` | `.Secure` | A string or null from Keychain or Credential Manager. Writes return null |
| `fs.read(path)`, `fs.write(path, text)`, `fs.remove(path)` | `.FileSystem` | App-local UTF-8 text or null for missing files. Writes return null |
| `fs.list(path?)`, `fs.stat(path)` | `.FileSystem` | Child names or a modification time in milliseconds. Missing files have a null time |
| `http.request(url, {method, body}?)` | `.HTTP` | HTTPS response with `status` and UTF-8 `body`. GET by default, POST for a body |
| `process.run(name, input?)` | `.Process` | A JSON value returned by a named bundled helper |
| `notifications.show(title, message?)` | `.Notifications` | Requests a notification. Delivery depends on the OS and user settings |
| `updates.check()` | `.Updates` | Request a [native update check](updates.md#custom-update-controls) for a signed release |

### File changes

```js
const stop = await capillary.fs.watch("draft.txt", async modified => {
  document.querySelector("output").textContent =
    modified === null ? "Removed" : await capillary.fs.read("draft.txt");
}, { interval: 500, onError: error => console.warn(error.code) });
// Call stop() when the document closes.
```

The initial stat establishes a baseline. Polls start after each callback completes. The default interval is 1,000 ms and the minimum is 100 ms. Changes can coalesce between polls. An initial read failure rejects the watch. A later failure stops it and calls `onError`.

### Background work

```js
const {status, body} = await capillary.http.request("https://api.example.org/summary");
if (status === 200) {
  const result = await capillary.process.run("summarize", {text: body});
  document.querySelector("output").textContent = result.summary;
}
```

Configure `services.http` with `api.example.org` and `services.process` with `summarize`. Bundle a trusted helper that accepts this input and returns a JSON object with a summary. These calls use a background queue, so ordinary Blood commands can continue. Use the returned promises for ordering. The renderer cannot provide a shell command or arbitrary executable path.

## Session and development APIs

Use [state handles, command batches and optional modules](state.md) for shared data, typed ordered results, routing and lazy services. [Pulse](../examples/pulse/README.md) binds these to two windows. Development builds expose [debug tracks](developer-tools.md) for explicit snapshot and restore hooks. Packaged builds omit the inspector and live reload.
