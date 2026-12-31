# Native services on macOS

Enable each service in the `services` object in [capillary.json](cli.md) and grant its permission only to trusted [Blood windows](blood.md). A grant lets every script in that window use the service. A missing setting or missing grant denies access. Apps that omit services keep the existing WebKit network policy and require no service-specific libraries.

| Setting | Window permission | Access |
| --- | --- | --- |
| `"sqlite": true` | `.SQLite` | Read and modify the app database |
| `"secure": true` | `.Secure` | Read and modify the app’s Keychain entries |
| `"fs": true` | `.FileSystem` | Read and modify app-local text files |
| `"http": ["api.example.com"]` | `.HTTP` | Make HTTPS requests to the listed hosts |
| `"process": ["summarize"]` | `.Process` | Run the listed bundled helpers |

For example, with `"services": {"sqlite": true}` in the manifest and `permissions: [.SQLite]` on the window, a page can bind parameters with the [renderer bridge](renderer.md).

```js
const rows = await capillary.invoke("cap.sqlite.query", {
  sql: "SELECT ? AS greeting",
  params: ["Hello"]
})
console.log(rows[0].greeting)
```

HTTPS and helper requests run in the background, with up to two concurrent operations. SQLite, storage and file operations stay on the serial app worker. The bridge limits requests to 1 MiB and replies to 4 MiB including JSON encoding. Failed calls reject with a `CapillaryError`.

## Local data

The app directory is `~/Library/Application Support/<app-id>/`. Keep the ID stable across releases.

- `cap.sqlite.query` takes `{sql, params}` and returns an array of row objects, empty for statements without results. Use a single statement with matching scalar parameters and distinct result column names. Booleans bind as 0 or 1. The database is `Data.sqlite`. Each call opens a fresh connection. Attachments, explicit transactions, virtual table creation, extension loading and PRAGMAs are blocked. Results must use finite numbers, UTF-8 strings or null. Queries have a five-second progress deadline, a 10,000-row limit and a 1 MiB result budget.
- `cap.secure.set` takes `{key, value}` with a string value. `cap.secure.get` and `cap.secure.remove` take `{key}`. Reads return a string or null. Writes and removals return null. Use nonempty keys up to 256 UTF-16 code units without control characters. The host uses generic passwords under the Keychain service `dev.capillary.<app-id>`.
- `cap.fs.write` takes `{path, text}`. It creates missing parent directories and atomically replaces the file. Other file operations take `{path}`. Use slash-separated paths relative to `Files/`. Absolute paths, traversal, symlinks and multiply linked files are blocked. Text is UTF-8 up to 1 MiB. `cap.fs.read` returns text and `cap.fs.stat` returns modification time in milliseconds since the Unix epoch. Both return null for a missing file. Writes and `cap.fs.remove` return null. `cap.fs.list` returns up to 4,096 sorted names. Use an empty path or `.` to list the root.

## HTTPS

`cap.http.request` accepts `{url, method, body?}` and returns `{status, body}`. List exact lowercase hosts in the manifest. Subdomains need separate entries. Only HTTPS GET and POST are supported. URL credentials are rejected. A POST body is UTF-8 plain text. The host uses an ephemeral URL session without stored cookies, credentials or caching. It returns redirect responses without following them. Check the status even when the promise resolves. The response must be UTF-8 up to 1 MiB. The session allows ten seconds of inactivity and fifteen seconds overall.

## Bundled helpers

Package a trusted native executable using `--helper /path/to/summarize` and list its basename in `services.process`. Call `cap.process.run` with `{name: "summarize", input}`. The host launches the matching executable in `Contents/MacOS/` directly, without a shell or caller-supplied command-line arguments. It rejects the main executable and symlinks.

Read one JSON value from standard input through EOF. Write one JSON value to standard output and exit with status zero within five seconds. Each direction is limited to 1 MiB. Standard error is discarded. Helpers run with the app’s OS privileges, so validate the input inside the helper.

## Native checks

Run [tests/services-mac.sh](../tests/services-mac.sh) on macOS. It checks the disabled build, compiles the production implementation, and exercises the worker in a temporary bundle. Test builds require an absolute `CAP_TEST_DIR` for SQLite and file storage and keep credentials in memory. The test suite supplies local HTTP responses and launches a disposable executable to check JSON exchange, errors and timeout handling.

For JSON endpoints, pass `{method: "POST", contentType: "application/json", body: JSON.stringify(data)}` to `capillary.http.request`. Plain text remains the default. The host chooses between two fixed media types. The optional [Cloud module](server.md#desktop-cloud-client) uses this option.
