# Plugins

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
