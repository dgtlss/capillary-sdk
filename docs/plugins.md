# Plugins

For SDK 1.2, [browse plugins](https://usecapillary.com/plugins), [install a scoped package](plugin-manager.md), [create a plugin](plugin-authoring.md) or [submit one for review](plugin-registry.md). Studio shows package details and requested permissions before you install from the CLI. The earlier built-in and registry commands remain available.

## Official registry plugins

Run `capillary registry list --kind plugin` to see the versioned modules. Review the [public registry](registry.md) sources before passing `--trust`. Install from the project root, or put the project directory immediately after the version. Pick the integrations you need.

| Source | Installation | Trusted window grants |
| --- | --- | --- |
| [SQLite](../registry/plugins/sqlite/1.1.0/index.js) | `capillary registry install sqlite@1.1.0 --trust` | `.SQLite` |
| [Auth](../registry/plugins/auth/1.1.0/index.js) | `capillary registry install auth@1.1.0 --host login.example.com --trust` | `.Secure`, `.HTTP` |
| [Notifications](../registry/plugins/notifications/1.1.0/index.js) | `capillary registry install notifications@1.1.0 --trust` | `.Notifications` |
| [Tray](../registry/plugins/tray/1.1.0/index.js) | `capillary registry install tray@1.1.0 --menu reset --trust` | App-wide Blood menu |
| [Files](../registry/plugins/files/1.1.0/index.js) | `capillary registry install files@1.1.0 --trust` | `.FileSystem` |

These integrations target macOS and Windows. Notifications also support Linux. The CLI verifies source hashes, copies the module to `web/capillary-plugins/NAME/index.js` (or the configured frontend) and enables the associated manifest settings. It preserves existing hosts and menu items. It runs no hooks. **Grant access separately** in `src/main.blood` and run `capillary inspect`. Every script in a granted window can access the underlying service. Keep untrusted scripts and remote content out of that window.

Load your entry script with `<script type="module" src="main.js"></script>` and import the modules from that script. If a bundler replaces the frontend on build, keep a copy in its static assets directory so the same files reach the output. Check the resulting project with `capillary registry verify sqlite@1.1.0` or the corresponding exact ID. Verification checks file integrity and the presence of required settings. Review specific hosts, tray actions and window grants separately.

### SQLite and files

```js
import { documents } from "./capillary-plugins/sqlite/index.js";
import { records } from "./capillary-plugins/files/index.js";

const drafts = await documents("drafts");
await drafts.set("today", { body: "Café at noon" });
const backups = records("backups");
await backups.write("today", await drafts.get("today"));
console.log(await backups.read("today"));
```

SQLite stores JSON by collection and ID in `capillary_documents` and binds all user data. The files example writes `backups/today.json` in app storage. Use short lowercase names beginning with a letter, with digits, underscores and hyphens allowed. Both stores return `undefined` for a missing record and preserve JSON null. Both expose `remove(id)`. Use `await backups.watch("today", handler)` to receive modification times and get a stop function. See [native service limits](services-mac.md) and [Windows storage](services-windows.md).

### Auth

Use your own HTTPS backend to issue a short-lived, single-use login code. The module exchanges that code, uses the OS credential store for the returned session token and checks session validity with the same host. No identity provider or server is bundled.

```js
import { auth } from "./capillary-plugins/auth/index.js";

const session = auth("login.example.com");
async function finishLogin(oneTimeCode) {
  await session.signIn(oneTimeCode);
  return session.signedIn();
}
// Call await session.signOut() when the user signs out.
```

Use an exact lowercase hostname of at most 240 characters in `services.http`. Configure the following JSON POST endpoints on a server you control. Enforce expiry, single use of login codes and authorization for every protected operation on the server.

| Endpoint | Body | Response |
| --- | --- | --- |
| `/session/exchange` | `{"code":"…"}` | HTTP 200 with `{"token":"…"}` containing 1–1024 visible ASCII characters |
| `/session/verify` | `{"token":"…"}` | HTTP 204 for a valid session, 401 for an invalid session |
| `/session/revoke` | `{"token":"…"}` | HTTP 204 when revoked, 401 if already invalid |

`signedIn()` returns false for a missing token or HTTP 401. Unexpected responses and network errors reject. Sign-out removes the local credential before requesting revocation. If that request fails, tell the user the server session could still be active. Never log credentials. Restrict `.Secure` and `.HTTP` to trusted windows and keep the host allowlist small.

### Notifications and tray

```js
import { notifier } from "./capillary-plugins/notifications/index.js";
import { onTray } from "./capillary-plugins/tray/index.js";

const notify = notifier();
const stop = onTray({ reset: () => document.querySelector("#reset").click() });
await notify("Your export is ready"); // Defaults to the app name as title.
// Call stop() when the view is disposed.
```

Identical pending notifications share a request. Delivery depends on OS settings. Tray items reference existing Blood menu IDs. Repeat `--menu` for multiple actions. A native handler can perform the action directly. To route a selected action to a page as above, put the following branch in `handle` before other menu handling and declare a `capillary.MenuItem` with ID `reset`.

```blood
if req.kind == .Menu && req.name == "reset" {
    ui.emit("main", "tray", req.name)
    return capillary.empty()
}
```

The same menu item can fire from the application menu. For apps that stay open without a window, handle those actions in Blood. See [background work](desktop-background.md).

### Update or remove a registry plugin

Remove imports and review any local changes before moving the installed module directory out of the frontend. The CLI refuses to overwrite it. Install and verify the new exact version for an upgrade. For removal, disable unused built-ins and remove unused grants. Files uses `fs`. Auth uses `secure` and `http`, so keep any hosts needed by other features. Stored data persists after removal. Sign out before disabling auth.

## Try the notes app

On macOS and Windows the [notes template](../templates/notes) stores notes in an app-local SQLite database. Start with a fresh app ID so the notebook has its own storage.

```sh
capillary new Journal --template notes --id dev.example.journal
cd Journal
capillary plugins
capillary inspect
capillary smoke
capillary dev
```

Type a note and choose **Save** or use Command-S on Mac or Ctrl-S on Windows. The editor also saves when you switch notes or choose **New note**. Save before quitting or reloading the page. Search filters saved titles. Delete asks for confirmation. The [smoke test](../templates/notes/tests/smoke.js) exercises these actions with isolated storage.

## Enable a built-in plugin

From an existing app, run the following commands.

```sh
capillary add sqlite
capillary plugins --json
```

The first command sets `services.sqlite` to `true` in `capillary.json`. The second shows the configured settings and required Blood permissions. You can also pass an app directory, as in `capillary add sqlite Journal`. Run `capillary plugins` outside a project to browse the catalog.

Window access is a separate decision. In `src/main.blood`, add `.SQLite` to the permissions of the trusted window that needs the database. Preserve the other grants that window still needs. For example, the [notes app](../templates/notes/src/main.blood) has a single grant.

```blood
capillary.Window {
    title: "Notes"
    permissions: [.SQLite]
}
```

Run `capillary inspect` to check the grants, then rebuild or restart the app. In a local page script you can now issue one SQL statement per call. Bind user input with placeholders. Each query returns an array of row objects.

```js
async function addEntry(text) {
  await capillary.sqlite.query("CREATE TABLE IF NOT EXISTS entries (body TEXT)");
  await capillary.sqlite.query("INSERT INTO entries (body) VALUES (?)", [text]);
  return capillary.sqlite.query("SELECT body FROM entries ORDER BY rowid DESC LIMIT 10");
}
```

A grant gives the page access to the entire service within the configured limits. For example, a page with `.SQLite` can delete all rows in the app database. Keep untrusted content out of privileged windows. For a narrow operation, consider a [Blood command](blood.md) with validated arguments.

## Built-in catalog

All JavaScript calls below are methods on `capillary`. The manager edits the indicated manifest key and prints the window grant to add. It never edits Blood source.

| Plugin | Manifest key | Window permission | JavaScript |
| --- | --- | --- | --- |
| `sqlite` | `services.sqlite` | `.SQLite` | `sqlite.query(sql, params = [])` |
| `secure` | `services.secure` | `.Secure` | `secure.get(key)`, `secure.set(key, value)`, `secure.remove(key)` |
| `fs` | `services.fs` | `.FileSystem` | `fs.read(path)`, `fs.write(path, text)`, `fs.list(path)`, `fs.remove(path)`, `fs.stat(path)` |
| `http` | `services.http` | `.HTTP` | `http.request(url, options)` |
| `process` | `services.process` | `.Process` | `process.run(name, input)` |
| `notifications` | `desktop.notifications` | `.Notifications` | `notifications.show(title, body)` |
| `tray --menu reset` | `desktop.tray` | App-wide | Handle `.Menu` in Blood |
| `single-instance` | `desktop.singleInstance` | App-wide | No renderer call |

File paths are relative to the app’s file storage. Use [`await capillary.fs.watch(path, handler)`](renderer.md#file-changes) for change notifications.

HTTP and process require explicit allowlists. Repeat a flag or run the command again to add entries. Existing entries are preserved.

```sh
capillary add http --host api.example.com --host files.example.com
capillary add process --executable thumbnail
```

Use exact HTTPS hostnames without a scheme, wildcard, port or path. Treat all responses as data. Use a bundled helper’s filename for process access. A helper receives JSON on standard input and writes JSON to standard output. Only bundle trusted executables and validate the input in the helper. Enabling process access does not copy a binary. Supply the matching binary when [building a release](signing.md) with `--helper`.

To narrow an allowlist, edit its array in the manifest. To disable the whole plugin, run `capillary remove http` or `capillary remove http Journal`. Removal leaves stored data, files and Blood declarations intact. Remove unused grants and renderer calls too. Changes take effect on rebuild.

## Register a trusted local Blood package

A local package is compiled as part of your app. Review its code first. The manager accepts a directory inside the project with a `package.blood` file. It never fetches dependencies or runs installation scripts. Keep packages outside the frontend directory and avoid symbolic links.

For example, place a reviewed package in `lib/reading`. From the project root, run the following commands.

```sh
capillary add lib/reading
capillary plugins
```

This adds `"lib/reading"` to the manifest’s `packages` array. Paths are relative to the app root, even when you pass a project directory to the CLI. Use `./reading` for a top-level directory. In `src/package.blood` add the dependency by its declared package name.

```blood
Package {
    name: "app"
    deps: [Dep { name: "capillary" }, Dep { name: "reading" }]
}
```

Use the library from Blood and run `capillary test`. To expose functionality to a page, declare and handle an explicit command. A local package receives no automatic renderer methods or window grants. See [local Blood packages](cli.md#local-blood-packages) for workspace details.

Remove unused calls and the dependency, then run `capillary remove lib/reading` to unregister the directory. Its files stay in place.
