# Native services on Windows

Enable each service in the `services` object in [capillary.json](cli.md) and add the matching permission to each trusted [Blood window](blood.md). Every script in a granted window can call that service. An omitted setting or permission denies access.

| Manifest setting | Window permission | Scope |
| --- | --- | --- |
| `"sqlite": true` | `.SQLite` | One SQLite database per app |
| `"secure": true` | `.Secure` | App-specific generic credentials for the current user |
| `"fs": true` | `.FileSystem` | Text files inside the app’s Files directory |
| `"http": ["api.example.com"]` | `.HTTP` | HTTPS requests to exact host names |
| `"process": ["summarize"]` | `.Process` | Named helper executables bundled beside the app |

For example, enable `"services": {"sqlite": true}` in the manifest and set `permissions: [.SQLite]` on the window. Then use the [renderer bridge](renderer.md) to bind a value.

```js
const rows = await capillary.invoke("cap.sqlite.query", {
  sql: "SELECT ? AS greeting",
  params: ["Hello"]
})
console.log(rows[0].greeting)
```

HTTPS and helpers share a background worker. SQLite, storage and file operations stay on the serial Blood worker. The bridge limits encoded requests to 1 MiB and replies to 4 MiB.

## Local data

Windows stores the app’s files under `%LOCALAPPDATA%\<app-id>\`. Keep the app ID stable across updates.

- **SQLite** uses the Windows system SQLite library and `Data.sqlite`. Each `cap.sqlite.query` call opens a fresh connection, executes one statement and returns an array of row objects. Statements without results return an empty array. Bind strings, finite numbers, booleans or null with `params`. Booleans bind as 0 or 1. Use distinct column names and convert binary data to text in SQL. The service blocks database attachments, explicit transactions, pragmas, virtual table creation and extension loading. Queries have a five-second progress deadline, a 10,000-row limit and a 1 MiB result budget.
- **Credential Manager** stores generic credentials under a target derived from the app ID and key. Use `cap.secure.set` with `{key, value}` and `cap.secure.get` or `cap.secure.remove` with `{key}`. Keys are case-sensitive and limited to 256 UTF-16 code units. String values must fit Windows’ credential blob limit. A missing key returns null. Setting and removing return null. Other applications running as the same Windows user may access generic credentials.
- **Files** use slash-separated paths relative to `Files\`. The host rejects absolute paths, traversal, Windows device names, alternate data streams, reparse points and multiply linked files. `cap.fs.write` accepts `{path, text}`, creates missing directories and atomically replaces the file. Other operations accept `{path}`. Use UTF-8 text without NUL characters, up to 1 MiB. `cap.fs.read` returns text and `cap.fs.stat` returns modification time in milliseconds since the Unix epoch. Missing files return null. Writes and `cap.fs.remove` return null. `cap.fs.list` returns up to 4,096 sorted names. Use an empty path or `.` to list the root.

## HTTPS

Call `cap.http.request` with `{url, method, body?}`. Specify `GET` or `POST`, and supply a plain UTF-8 string body only for POST. List lowercase host names in the manifest. Subdomains require separate entries. The grant applies to all HTTPS ports on that host. URL credentials are rejected.

WinHTTP leaves redirects to the caller and disables automatic authentication and cookies. Inspect `status` in the returned `{status, body}`, including for 3xx and error responses. The body must be UTF-8 and at most 1 MiB. The host sets five-second WinHTTP timeouts and checks a fifteen-second deadline between reads.

## Bundled helpers

Package the helper with [the Windows signing and packaging options](signing.md) and place it beside the app executable. For a manifest entry of `"summarize"`, call `cap.process.run` with `{name: "summarize", input}`. The host appends `.exe` if needed. The requested name must exactly match the manifest entry.

The host starts the executable directly without a shell or extra command-line arguments. The helper reads one JSON value from standard input through EOF, writes one JSON value to standard output and exits with status zero. Standard error is discarded. Each direction is limited to 1 MiB. The host terminates the job after five seconds or on failure. Helpers run with the app’s Windows privileges. Bundle trusted code and validate its input.

## Native checks

[The service tests](../tests/services-windows.cpp) use a temporary data directory and a disposable copy of the test executable. Test builds keep credentials in memory and use the host’s `CAP_TEST_DIR` for files and SQLite. Tests reject unauthorized HTTP destinations without contacting a live service. They do not exercise production Credential Manager entries or live TLS.

From an x64 Visual Studio developer command prompt after the [Windows build setup](windows.md) has generated `build\Capillary.h`, run the following commands from the SDK root.

```bat
for /f "delims=" %i in ('python tools\windows_deps.py') do set "JSON_DIR=%i"
cl /nologo /std:c++17 /utf-8 /EHsc /DUNICODE /D_UNICODE /DNOMINMAX /DCAP_TEST=1 /DCAP_SERVICES=1 /Ibuild /I"%JSON_DIR%" /Fobuild\ native\windows\files.cpp tests\services-windows.cpp /Febuild/services-test.exe
build\services-test.exe
```

For JSON endpoints, pass `{method: "POST", contentType: "application/json", body: JSON.stringify(data)}` to `capillary.http.request`. Plain text remains the default. The host chooses between two fixed media types. The optional [Cloud module](server.md#desktop-cloud-client) uses this option.
