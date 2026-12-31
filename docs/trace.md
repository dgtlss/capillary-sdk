# Trace log viewer

[Trace](../examples/trace/) opens at the end of a log, even when the file is several gigabytes long. Its Blood reader seeks directly to a small window of bytes. Opening the file requires no index or initial scan.

## Try it

From the SDK root, launch the built-in sample.

```sh
./capillary run examples/trace
```

Click **1 error** to inspect a payment timeout. Search for `payment` and press Enter to step through the incident. Turn on **Follow** to generate new sample events. The sample rolls off older records at 64 KiB. **File → Open Sample Log** resets it.

On macOS, drop a single file, use **File → Import Files…**, or open a `.log` document with Trace in Finder. Windows also accepts file drops. The CLI accepts a local file on launch.

```sh
./capillary run examples/trace --log "/path/to/service.log"
./capillary new ../MyLogs --template trace
./capillary dev ../MyLogs --log "/path/to/service.log"
```

### Navigation

The gutter shows zero-based **byte offsets**. A true line number would require counting all earlier newlines. The footer shows the start and exclusive end of the loaded window and the total byte count. Use the slider to seek by proportion. Its arrow buttons move one window, and the outer buttons go to the start or end.

| Action | Keyboard |
| --- | --- |
| Focus search | Command-F |
| Next match | Enter in search or Command-G |
| Previous match | Shift-Enter or Shift-Command-G |
| Cancel a scan | Escape |
| Follow or pause | Command-L |
| Toggle wrapping | Shift-Command-R |
| Go to either end | Home or End with the log focused |
| Read across window boundaries | Page Up or Page Down at an edge |

Use Control in place of Command on Windows and Linux. Tab reaches the log, search, severity buttons, slider and navigation controls. Error and warning counts describe the current window. Activate either count to cycle through its rows. Trace recognizes common text prefixes such as `14:27:12.207  WARN`. Unrecognized text remains readable.

**Follow** polls about every 650 ms. Scrolling up, searching or navigating pauses it. Resume to jump to the latest rows. Each refresh checks the current path, so a writer can append, truncate or replace the file. A missing file is retried while Follow remains on. Very fast writers can produce more than a window between polls. Trace shows the latest window and keeps no archive of rotated files.

## Read and search limits

The [Blood handler](../examples/trace/src/main.blood) gets the selected path from a native document or drop activation, or from `CAP_TRACE_LOG` set by the CLI. The manifest opts into `--log` with `"trace": true`. The CLI resolves the input before launch. Blood opens the absolute path read-only with `ReadNonBlockNoFollow`, checks the open descriptor for a regular file and closes it on every return. Replacing the final path component with a symlink is refused. No renderer command selects an arbitrary path. The webview receives the basename, file metadata and bounded text, with no general file, clipboard or network grant. File contents are displayed as text.

The [reader](../examples/trace/src/reader.blood) uses `std.sys.Fs.read_at` and 64-bit positions. File sizes are limited to the largest integer the JavaScript bridge can represent exactly, 2⁵³ − 1 bytes.

- A page reads at most **32 KiB** and returns at most **256 rows**. Exceptionally long records appear in fragments. UTF-8 decoding replaces invalid bytes with �. LF and CRLF are recognized.
- Search matches literal, case-sensitive text up to **512 UTF-8 bytes** on one line. A request examines up to **2 MiB** of candidate positions plus at most 511 bytes of overlap. A match spanning two chunks is found in either direction. Each reply contains progress or a byte offset. The webview requests the next chunk only after the previous one completes.
- A new search starts at the beginning, or at the end for reverse search. Repeating a search wraps once. Search uses the size at the start of the scan. Continue searching after an append to include new records. Concurrent rewrites can invalidate a search, so retry after rotation.
- The [renderer](../examples/trace/web/main.js) discards stale replies after cancellation or a new navigation. It keeps one rendered page. The app stores no log history on disk.

## Verify with disposable files

```sh
./capillary test examples/trace
./capillary smoke examples/trace --appearance light
./capillary smoke examples/trace --minimum --appearance dark
python3 tests/trace_benchmark.py
```

The [webview smoke script](../examples/trace/tests/smoke.js) exercises the sample, menus, search, paging, permissions and Follow. With `--log` it checks the chosen file's initial window without editing the file or logging its contents.

The [POSIX benchmark](../tests/trace_benchmark.py) builds the smoke host and creates three fixtures in a temporary directory. A dense 64 MiB log and a sparse 5 GiB log each receive 32 seeks, boundary checks and a forward search to the final record. The [webview driver](../tests/trace_benchmark.js) times those operations across the native bridge. A third run checks real appends, rename and replacement, and truncation. Use `--gib 10` to increase the sparse fixture to 10 GiB. The filesystem must support sparse files or have space for the full fixture.

Each JSON record includes webview readiness, peak native host RSS from `wait4`, and the measured operation results. The test fails if host RSS exceeds 256 MiB. This measurement excludes separate WebKit processes and filesystem cache. The sparse scan reports **logical** throughput. Zero-filled holes and warm caches make it unsuitable for estimating storage bandwidth.
