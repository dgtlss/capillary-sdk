# ServiceKit on macOS

ServiceKit builds one optional, app-specific executable for the existing [process service](services-mac.md#bundled-helpers). It can stream binary files in chunks, index and watch a private directory, compress and extract ZIP files, make thumbnails, create and render PDFs, and classify images locally. The host and renderer need no additional libraries when you omit it.

Build and run on Apple Silicon with macOS 15+ and Xcode Command Line Tools. Building the example app also requires [Blood](cli.md#requirements). The packaged app uses system frameworks and libarchive. Windows and Linux can inspect the policy. They cannot build or run this helper.

## Try Paper Proof

From the SDK root, build the [example](../examples/servicekit/README.md) and launch its locally signed app.

```sh
./capillary servicekit inspect examples/servicekit --json
./capillary servicekit build --app examples/servicekit
open "examples/servicekit/.capillary/servicekit/Paper Proof.app"
```

Edit the note and choose **Save PDF and preview**. The helper creates a PDF, renders its first page, and archives both files. To see the resulting index from the CLI, run the following command under the same macOS account.

```sh
printf '%s\n' '{"op":"index"}' | ./capillary servicekit run examples/servicekit
```

`run` recompiles from SDK source in a temporary directory and sends one JSON request over stdin. It shares the app’s private data and compiled grants. It prints the reply as JSON and exits nonzero on failure. The CLI runs directly under your account and has no Blood window permission check. Only run trusted projects.

## Grant access

1. Add `"services": {"process": ["cap-servicekit"]}` to [capillary.json](cli.md). Merge with any existing services.
2. Grant `permissions: [.Process]` only to trusted Blood windows. Every script in those windows can invoke **every** helper on the app's process list.
3. Create `servicekit.json` next to the manifest. Use just the operations needed by this app. The file is limited to 4 KiB.

```json
{"operations": ["append", "read", "index", "watch"]}
```

4. Run `./capillary servicekit build MyApp` to create `MyApp/.capillary/servicekit/cap-servicekit`. Add `--app` for a local ad hoc signed app beside the helper. The standard `run`, `dev`, `build`, `package` and `smoke` commands do not copy this helper. For distribution, pass `--helper MyApp/.capillary/servicekit/cap-servicekit` to [release](signing.md) with your normal signing and notarization options.

The app ID and operation list are compiled into the helper. Rebuild and repackage it after either changes. Use the matching helper for each app. Inspection checks the manifest and policy, without running Blood or checking the window grant. Use `capillary inspect MyApp` to check the window declaration.

The host runs a fresh process per call, limits each direction to 1 MiB, and enforces a five-second deadline. The helper rejects unknown fields and ungranted operations. The caller cannot supply commands, arguments, directories, URLs or model paths. A host denial, crash or timeout rejects the promise. A completed helper request returns either `{ok: true, ...}` or `{ok: false, error}`. Errors include `forbidden`, `invalid`, `file`, `store`, `range`, `write`, `zip`, `format` and `unavailable`.

## Stream and watch files

Each operation takes a single JSON object. This example writes and reads three bytes, then watches for a new directory revision.

```js
async function call(op, fields = {}) {
  const result = await capillary.process.run("cap-servicekit", { op, ...fields })
  if (!result.ok) throw new Error(op + " failed (" + result.error + ")")
  return result
}

const name = "sample-" + Date.now() + ".bin"
const written = await call("append", { name, offset: 0, data: "AAEC" })
let offset = 0
for (;;) {
  const chunk = await call("read", { name, offset })
  const bytes = Uint8Array.from(atob(chunk.data), c => c.charCodeAt(0))
  console.log(bytes.length, "of", written.next)
  if (chunk.eof) break
  offset = chunk.next
}
const { revision } = await call("index")
const update = await call("watch", { since: revision, timeoutMs: 1000 })
if (update.files) console.log(update.files)
```

| Operation | Fields and result |
| --- | --- |
| `append` | Supply `name`, byte `offset`, and base64 `data` for 1–262144 bytes. Offset zero creates a new file exclusively. To extend it, pass the previous response’s `next` offset. A stale offset fails. |
| `read` | Supply `name`, optional `offset` (default 0) and optional `length` (1–262144 bytes, default 262144). Returns base64 `data`, `next`, total `size`, and boolean `eof`. Decode each chunk separately. |
| `index` | Returns a sorted `files` array, total `bytes` and an opaque `revision`. Each item has `name`, `size`, `modified` in Unix milliseconds and the nanosecond component of the modification timestamp. |
| `watch` | Pass `since` from a previous index and optional `timeoutMs` (1–2000, default 1000). The helper polls metadata about every 100 ms. A changed snapshot returns an index. A timeout returns only `ok` and `revision`. |

For continuous observation, await each watch before issuing the next and stop scheduling when the window closes. Polling can coalesce or miss transient changes. Each outstanding call occupies one of the host’s two background service slots.

## Archive and media operations

Add each operation you use to the policy and rebuild. Every operation that writes a file returns its `name` and final byte offset `next`. Use `read` to retrieve the output.

| Operation | Request fields | Behavior |
| --- | --- | --- |
| `zip` | `names` array, `output` | Creates a compressed ZIP with 1–64 distinct flat regular files, up to 16 MiB combined. |
| `extract` | `name`, `member`, `output` | Reads a ZIP up to 17 MiB. Validates all members before saving one selected file under a fresh name. Rejects paths, links, case-insensitive duplicates, encryption and expansion beyond 64 members or 16 MiB total. |
| `thumbnail` | `name`, `output`, optional `pixels` | Uses ImageIO to make an orientation-aware PNG from a single JPEG or PNG up to 16 megapixels. |
| `pdf.create` | `text`, `output` | Typesets plain text using Core Text on US Letter pages. Up to 4096 UTF-16 units and 16 pages. |
| `pdf.render` | `name`, `output`, optional `page`, optional `pixels` | Renders an unencrypted PDF page to PNG with Core Graphics. Pages are numbered 1–64, default 1. |
| `classify` | `name` | Returns up to five `labels` with `label` and `confidence` for a supported image. Requires the optional Vision grant described below. |

Media input files are limited to 16 MiB. For PNG output, `pixels` sets the maximum long edge from 16–1024, default 512. Complex inputs can exceed the host deadline even within these bounds.

The `classify` grant links Apple Vision and uses its built-in on-device `VNClassifyImageRequest`. No model is bundled or downloaded by ServiceKit. Labels and confidence depend on the OS. An unavailable classifier returns `unavailable`. There is no general-purpose Core ML model loader or custom inference graph.

## Storage and trust

The helper opens `~/Library/Application Support/<app-id>/ServiceKit/` separately from the host’s text file store. It requires a private, user-owned directory and creates it with mode 0700. New files use mode 0600. Names contain 1–96 ASCII letters, digits, dots, underscores or hyphens and must start with a letter or digit. Paths, symlinks, non-regular files and multiply linked files are refused. The store allows up to 512 files and 512 MiB combined. Keep this directory dedicated to the helper. Unexpected entries can cause index and write operations to fail.

Outputs require unused names. Only `append` can extend an existing file. There is no renderer delete or overwrite operation. Manage retention from trusted native code or close the app and move old outputs out of the store. A terminated request can leave a partial file. Check the index before resuming. Files are local, unencrypted and accessible to other software running as the same account. Treat parser inputs as trusted app data. The process inherits the app’s OS privileges and does not provide a sandbox.

## Verify

Run `python3 tests/servicekit_test.py` for policy checks and, on macOS, native functional tests including a real host exchange. Run `python3 tests/servicekit_smoke.py` in a macOS desktop session for the WebKit example. Both use disposable directories for file operations.
