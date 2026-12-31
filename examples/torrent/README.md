# Torrent data explorer

Open local CSV files and standalone SQLite snapshots, or try a synthetic order book. The [virtual grid](../../docs/grid.md) reads 128 rows at a time. Blood generates sample rows on demand and keeps a file index for CSV. No database server, SQL execution or external service is involved.

```sh
./capillary run examples/torrent
./capillary smoke examples/torrent --timeout 60
./capillary smoke examples/torrent --input /absolute/path/orders.csv --timeout 60
```

## Explore orders

1. Choose **Orders · 10M** and press ⌘G or Ctrl+G. Enter 10000000 to jump to the final row.
2. Pick **Status** in the sidebar. Insights shows the four most common values in the first 256 matching rows. The percentages describe that sample.
3. Use ⌘F or Ctrl+F to search across columns. Click a header to sort ascending, then again to reverse it. Columns containing only JSON integers sort numerically. Other columns use text order. Sorts accept up to one million matches and an estimated 64 MiB of keys. Filter larger views first.
4. Double-click a cell or press Enter to edit it. Edits stay with the source row. Reapply the query to refresh membership or ordering. **Revert** clears edits and the current view.
5. Select a row and choose **Export CSV** to save up to 500 rows starting there. The dialog accepts a payload under 1 MB. Spreadsheet formula prefixes get a leading apostrophe. Choose a different filename to preserve the original.

The reader opens files read-only. Session edits disappear when you leave the source or quit. The app remembers sidebar visibility, Insights visibility and sample size. It never saves imported paths or rows to preferences.

## Open files

Use ⌘O or Ctrl+O, or drop one local file. The native picker sends the path directly to Blood. The grid receives only display metadata and requested rows. The app rejects stale generations and checks file identity, size and modification time before further reads. Reopen changed files.

- CSV requires UTF-8, a header, consistent widths and LF or CRLF. Quoted commas, doubled quotes, multiline values and a leading BOM are supported. The index holds 64-bit offsets for up to 10 million rows. Records including the terminator may occupy up to 64 KiB. Indexing advances in 4 MiB steps. Pause to inspect an indexed prefix.
- SQLite requires a standalone UTF-8 format 3 snapshot with ordinary rowid tables. Use SQLite’s backup command to create a consistent snapshot before opening a live database. WAL, virtual tables, generated columns and WITHOUT ROWID are unsupported. The selected table is decoded incrementally and retained in memory up to one million rows or 128 MiB of estimated values. Individual records are limited to 1 MiB.
- Both readers accept up to 128 columns. A session allows 10,000 edited cells of up to 2 KiB each. Search scans in increments of up to 8,192 rows. Cancellation clears the view between increments. The final sort runs as one operation.

## Run the file tests

From the SDK root run `python3 examples/torrent/tests/imports.py` to exercise table switching and a 50,000-row search through the native app. Append `--large` for 10 million rows. The temporary file takes about 2.3 GB. Run `python3 examples/torrent/tests/csv_index.py` and `python3 examples/torrent/tests/sqlite.py` for parser fixtures. The [performance guide](../../docs/performance.md) explains the visible scrolling test.
