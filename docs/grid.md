# Virtual data grid

The grid is a standalone ES module for a webview. It requests slices of a result set by index. A Blood [dataset](dataset.md), a database command or an in-memory array can supply the same interface.

Add `"modules": ["grid"]` to `capillary.json` to stage the JavaScript, stylesheet and declarations at build time. For an editable local copy, run `capillary modules` in a project with no existing `capillary-modules` directory. Choose one installation method per module.

## Connect a dataset

Give the host a definite height. In a shrinking flex or grid panel, set `min-height: 0` and `min-width: 0` on the panel. Load both stylesheets before the local module script.

```html
<link rel="stylesheet" href="./capillary-modules/grid.css">
<link rel="stylesheet" href="./app.css">
<label>Depot <input id="depot" type="search"></label>
<div id="parcels"></div>
<script type="module" src="./app.js"></script>
```

```css
#parcels {
  height: 65vh;
  --cap-grid-padding: 14px;
}
```

This example uses the parcels table in the [dataset guide](dataset.md). The query engine applies the sort and depot filter to the whole result set. A zero-limit query gets the new count without transferring rows.

```js
import {createGrid} from "./capillary-modules/grid.js";

const parcels = capillary.dataset("parcels");
const depot = document.querySelector("#depot");
let filter = {}, sort = "", direction = "asc";
const grid = createGrid(document.querySelector("#parcels"), {
  label: "Parcels",
  columns: [
    {key: "reference", label: "Reference"},
    {key: "depot", label: "Depot", width: 160},
    {key: "grams", label: "Weight (g)", width: 128, align: "end"},
  ],
  rowCount: await parcels.count(),
  async load(offset, limit) {
    return (await parcels.query({filter, sort, direction, offset, limit})).rows;
  },
  sort(key, next) {
    sort = key;
    direction = next;
  },
  async filter(text) {
    filter = text ? {depot: {contains: text}} : {};
    return (await parcels.query({filter, limit: 0})).total;
  },
  error(reason) { console.error(reason); },
});
depot.onchange = () => grid.filter(depot.value.trim());
```

## Data and lifecycle

- `rowCount` is the number of data records. All callback indices are zero-based positions in the current result. A row object supplies values under the column keys. The grid renders text, with empty cells for null or missing values.
- `load(offset, limit)` returns an array or a promise for exactly `limit` records. The last request shrinks to fit. Bound the size of individual values to respect the bridge's reply limit. A failed or incomplete page displays “Unavailable”. Press Enter in the affected page to retry.
- `sort(key, direction)` receives `"asc"` or `"desc"` when the user activates a header. Omit the callback to disable sorting. Connect an external search box or filter panel with `grid.filter(query)`. The optional `filter(query)` callback can return the new count. Both callbacks can be asynchronous. Completion reloads from the top. Calling `refresh` inside a callback takes precedence.
- `grid.refresh(rowCount?)` clears cached pages and cancels an open editor. It preserves the scroll position and selection within the new bounds. Use it after imports, writes that affect ordering, or external changes to the query. Without an argument it keeps the current count.
- `grid.scrollTo(rowIndex)` aligns the requested row with the top when possible, leaving selection alone. `select(rowIndex, key)` observes pointer and keyboard selection.
- `error(reason)` receives current load, edit and query errors. `grid.dispose()` disconnects resize observation, cancels scheduled work and removes the grid. It is safe to call twice. Detach any external search or subscription callbacks owned by the app.

Refresh, newer queries and disposal discard outdated results. They cannot stop work already running in a service or undo mutations inside application callbacks. Capture query parameters before awaiting a read. When changing shared state after an asynchronous operation, check that the application still wants that result.

## Write a cell

Set `editable: true` on writable columns and supply `edit(rowIndex, key, valueString)`. Resolve after persisting the change. Throw or reject to retain the previous value. For example, an app with its own write command could supply this callback.

```js
async function edit(rowIndex, key, valueString) {
  if (key !== "grams") throw new Error("Read-only column");
  const grams = Number(valueString);
  if (!valueString.trim() || !Number.isSafeInteger(grams) || grams < 0)
    throw new Error("Enter a nonnegative integer");
  const {rows} = await parcels.query({filter, sort, direction, offset: rowIndex, limit: 1});
  await capillary.invoke("parcels.setWeight", {reference: rows[0].reference, grams});
  grid.refresh();
}
```

The example assumes a stable query snapshot and a unique reference. For a changing source, capture the stable ID and version when loading a record and check them on the server. Authorize and validate the write in Blood. The dataset query interface itself is read-only.

## Keyboard and appearance

Tab into the grid, then use the arrow keys to move. Home and End move across the current row. Add Control or Command to reach the first or last cell. Page Up and Page Down move by a viewport with one row of overlap.

Move up from the first row to reach column headers. Enter or Space sorts. Shift + Left or Right changes the column width by 10 pixels. A pointer can drag the divider. Enter, F2 or a double-click opens an editable cell. Enter or leaving the input saves, and Escape cancels. Tab can leave the grid.

Use `label` for the accessible name. The header is row 1 in the accessibility tree. Each mounted row and cell reports its absolute position. The grid keeps one tab stop, a visible focus outline and a live error message.

`rowHeight` defaults to 32 CSS pixels and accepts integers from 24 to 512. Fixed column widths use CSS pixels, clamped to 64–4096. Columns without a width share available space with a 144-pixel minimum. The default theme follows the system. Set `data-theme="light"` or `data-theme="dark"` on the host for an explicit theme. Override inherited `--cap-grid-*` variables for `font`, `padding`, `background`, `color`, `header`, `muted`, `rule`, `divider`, `hover`, `selection`, `accent` and `error`.

## Working set

The grid recycles the visible rows plus eight on each side. One more row can remain mounted during editing. Each row includes all columns. The default cache holds 16 pages of 128 records, expanding for unusually tall viewports. Up to four page reads run concurrently for the current query. During a fling the grid prioritizes the current viewport and reads ahead in the direction of travel.

At 32 pixels each, ten million rows would require 320 million CSS pixels. The grid limits the native scrolling body to four million pixels and moves its logical origin in segments. Local motion stays pixel-for-pixel, while large scrollbar jumps map across the full result. Use `grid.scrollTo` for exact positioning. The source remains responsible for fast indexed range queries.
