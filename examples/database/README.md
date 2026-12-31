# Quarry

Quarry is a read-only SQLite client for Capillary 1.1 on macOS. Explore one million synthetic orders, run SQL against a local database, or keep several queries open in tabs. All processing stays on the Mac.

![Quarry showing the latest orders in the sample database](../../docs/images/database.png)

## Run

Use the SDK's [Mac build requirements](../../docs/cli.md#requirements), including Blood 0.0.26 and Xcode Command Line Tools. This example also uses the developer tools' `/usr/bin/python3` and its standard-library SQLite module **at runtime**. It requires no package installation, server, or network connection.

From the SDK root, run

```sh
./capillary run examples/database
```

The first launch creates the sample under `~/Library/Caches/dev.capillary.quarry/sample/`. Allow a few seconds and about 150 MB of free space. The sample is disposable and rebuilt if missing. Smoke builds use the CLI's temporary directory.

## Explore data

- Press **⌘O**, click the folder, or drop one standalone SQLite file into the window. You can also set `QUARRY_DATABASE` to an absolute file path at launch. Switching databases clears tabs and history.
- Search the schema by table, view or column name. Click a table to browse it, expand the arrow to see its columns, or click a column to insert its quoted name into the editor.
- Click **+** for a new tab. Enter one read query and press **⌘Enter** or **⌘R**. Drag the divider to resize the editor. **⌘Y** opens the last 32 successful queries for this connection.
- Press **⌘F** to filter across the whole result or a specific column. Matching is literal, with SQLite's default ASCII case folding. Click a column heading to cycle through ascending, descending and original order.
- Enter a page number and press Return. Try page **10000** in Latest orders at 100 rows per page. Select a row and double-click to inspect it. With the grid focused, use the arrow keys to change rows and **⌘C** to copy a row.
- **⌘E** exports the displayed page as CSV. NULL becomes an empty field, BLOBs become size labels, and long strings use their displayed previews. Formula-like text gets a leading apostrophe. For exact binary data, select a small range with SQLite's `hex(substr(...))`.

For example, open the sample and compare shipped orders across regions.

```sql
SELECT c.region, COUNT(*) AS orders, ROUND(SUM(o.total_usd), 2) AS sales_usd
FROM orders AS o JOIN cities AS c USING (city)
WHERE o.status = 'Shipped'
GROUP BY c.region
ORDER BY sales_usd DESC;
```

## How the client works

[Blood](src/main.blood) owns the selected path, file fingerprint, connection generation, native menu and request limits. Only the native file events and launch environment supply paths. The renderer has three commands and grants for the import dialog, clipboard writes and text exports. It has no shell, filesystem, network or direct SQLite grant.

Blood launches the bundled [reader](web/reader.py) in isolated Python mode with a fixed executable and passes JSON on stdin. On a new query or filter, Blood starts the page and count workers before waiting for either. Paging reuses the count. If a count times out, the extra row fetched by the page worker still enables forward navigation. The timer shows SQLite page work. Hover for the full request time including worker startup.

The [sample generator](web/sample.sql) creates consecutive integer order IDs. Latest orders can seek by primary key even on the final page. General SQL uses a subquery with bound paging and filter parameters. Deep offsets, substring filters and unindexed sorts can take longer. Use a deterministic `ORDER BY` with a unique tie-breaker for stable pages across independent reads.

## Safety and limits

Use **closed, standalone snapshots**. Quarry declines files with a WAL or rollback journal alongside them. For an active database, make a consistent backup with the source application's backup tool before opening it. SQLite opens snapshots with `mode=ro&immutable=1`, so it skips locks and assumes no concurrent writer. Blood checks the chosen file's identity, size and timestamps before and after reads. Reopen it if it changes.

The reader enables query-only mode, disables trusted schema and installs a SQLite authorizer for user queries. It rejects writes, attachment, direct PRAGMAs, extension loading and multiple statements. Use a single SELECT, VALUES or WITH query that can run as a subquery. SQL is limited to 32 KiB, each page to 200 rows and 256 columns, and encoded row data to 750,000 bytes. Long strings show a 4,096-character preview. The inspector shows up to 32 BLOB bytes. Integers outside JavaScript's safe range retain their decimal digits. SQLite has a five-second progress deadline per worker and a 96 MiB heap limit. The helper runs with the user's OS privileges. Use trusted local snapshots.

## Verify on Mac

Run from the SDK root with `QUARRY_DATABASE` unset for the sample tests.

```sh
./capillary test examples/database
./capillary smoke examples/database --timeout 45
./capillary smoke examples/database --minimum --timeout 45
python3 examples/database/tests/local.py
./capillary smoke examples/database --script examples/database/tests/show.js --snapshot docs/images/database.png
```

The WebKit smoke test exercises the million-row grid, keyboard and menu commands, CSV export, failed import recovery, paging, filtering, sorting, inspection, tabs, history, joins and SQL errors. The local test opens a temporary SQLite fixture, checks unusual identifiers and value types, tries disallowed statements and verifies the original bytes, timestamp and directory contents.
