# Data grid and code editor

Add both controls to a [Capillary UI](ui.md) project with `capillary ui add data-grid code-editor` from the project directory. Each control can also be installed separately. Both run offline with the core theme, without a bridge or network grant.

Load the styles and deferred classic scripts in your frontend. Include the corresponding `.d.ts` files in a TypeScript project. Use UTF-8 for the page and keep application code and CSS in external files for the default content security policy.

```html
<meta charset="utf-8">
<link rel="stylesheet" href="capillary-ui/ui.css">
<link rel="stylesheet" href="capillary-ui/data-grid.css">
<link rel="stylesheet" href="capillary-ui/code-editor.css">
<link rel="stylesheet" href="main.css">
<script defer src="capillary-ui/ui.js"></script>
<script defer src="capillary-ui/data-grid.js"></script>
<script defer src="capillary-ui/code-editor.js"></script>
<script defer src="main.js"></script>

<div id="orders"></div>
<div id="source"></div>
```

Give each empty host a definite height in `main.css`. Set `min-width: 0` and `min-height: 0` on any shrinking parent panels too.

```css
#orders, #source { height: 420px; min-width: 0; min-height: 0; }
```

Call `CapillaryUI.theme()` once on startup. The controls inherit the theme and platform metrics. Call `destroy()` on each instance before unmounting or replacing it.

## Explore a million orders

This `main.js` example generates records on demand. The grid stores edits by the original record index. The callback can also update your application's model.

```js
CapillaryUI.theme();

const changes = new Map();
const grid = CapillaryDataGrid(document.querySelector("#orders"), {
  label: "Orders",
  rowCount: 1_000_000,
  getRow: i => ({
    id: i + 1,
    name: "Order " + (i + 1),
    quantity: i % 100,
    status: i % 3 ? "Ready" : "Pending",
  }),
  columns: [
    { key: "id", label: "ID", width: 108, align: "end" },
    { key: "name", label: "Name", editable: true },
    {
      key: "quantity", label: "Quantity", width: 120, align: "end", editable: true,
      parse(text) {
        if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)))
          throw new Error("Enter a nonnegative whole number.");
        return Number(text);
      },
      format: value => value.toLocaleString(),
    },
    { key: "status", label: "Status", width: 140 },
  ],
  onEdit(index, key, value) {
    changes.set(index, { ...changes.get(index), [key]: value });
  },
});
```

For records already in memory, pass `rows: orders` in place of `rowCount` and `getRow`. Keep the source length and record order stable for the lifetime of the grid. `getRow(sourceIndex)` must be synchronous and inexpensive. The grid leaves source objects untouched. For paged data from a database or asynchronous writes, see the [virtual grid module](grid.md).

- **Columns** use unique property keys and text labels. Fixed widths are in CSS pixels, clamped to 64–4096. Flexible columns share the remaining space with a 128-pixel minimum. Choose `align` from `"start"`, `"center"` or `"end"`. The fixed `rowHeight` defaults to 32 and accepts integers from 24 to 512.
- **Filter** with the search field or `await grid.filter("ready")`. A case-insensitive substring can match any displayed cell, including the output of `format(value, row, sourceIndex)`. An empty string clears the filter. `grid.rowCount` reports the applied result count.
- **Sort** by clicking a header or calling `await grid.sort("quantity", "desc")`. Omit the direction to start ascending and toggle on repeated calls. Use `sortable: false` for a fixed header. Sorting compares raw values with JavaScript relational operators, treats missing values as empty strings and preserves source order for ties. Use a consistent data type per column.
- **Navigate** with arrows, Page Up and Page Down. Home and End move across a row. Add Control or Command for the first or last cell. Move up from the first row and press Enter or Space on a sortable header. `grid.select(125, "name")` selects a cell and `grid.scrollTo(125)` scrolls without changing selection. Both use zero-based **display** positions. The optional `onSelect(sourceIndex, key)` receives the **source** position.
- **Edit** with a double-click, Enter or F2 on an editable cell. Enter or leaving the input saves, and Escape cancels. Edits are strings unless `parse(text)` converts them. Supply a parser for numbers and other non-string values. Throw from `parse` or the synchronous `onEdit(sourceIndex, key, value)` to reject an edit. Enter keeps an invalid draft open for correction. Leaving an invalid draft restores the previous value. Accepted changes can move the row or remove it from a filtered result. Persist changes in your app if they need to survive unmounting.

The initial view reads only the visible rows plus a small buffer. Scrolling keeps the active cell mounted for assistive technology. A bounded scroll range accommodates a million rows even at large row heights. Use `scrollTo` for exact positioning. Filtering scans the full source. Sorting builds a temporary key cache and merges typed index arrays. Both yield to browser input in batches, and a subsequent query supersedes unfinished work. The previous results remain visible during computation. Query and edit errors appear above the grid.

## Edit and search source

Add the editor to the same `main.js`. Keep a draft in memory or connect `onChange` to your app's save workflow.

```js
let draft = "pub fn start() -> State {\n    State {}\n}\n";
const editor = CapillaryCodeEditor(document.querySelector("#source"), {
  label: "Application source",
  value: draft,
  language: "blood",
  minimap: true,
  onChange(value) { draft = value; },
});
```

- The native multiline input supports selection, clipboard operations, undo and text composition. Tab moves focus between controls. Long lines scroll horizontally. Set `readOnly: true` to allow search and selection without editing.
- Choose `"javascript"` (default), `"typescript"`, `"json"`, `"blood"`, `"python"` or `"text"`. A lightweight lexical highlighter colours visible lines. It does not validate, compile or execute source. The document stays in memory and line offsets are rebuilt on edits.
- Use Command+F or Ctrl+F inside the editor to focus Find. A single-line selection seeds the search. Search is literal and case-insensitive. Enter and Shift+Enter cycle through results, including across the end of the document. Escape clears the search and returns to the text. `editor.find("State")` selects the first match and returns the match count. Pass an empty string to clear.
- Click or drag the minimap to scroll. With the minimap focused, use Up, Down, Page Up, Page Down, Home or End. It hides in panels up to 440 pixels wide. Set `minimap: false` to omit it entirely.
- `editor.getValue()` reads the current text. `editor.setValue(text)` replaces it and resets the cursor and scroll position without firing `onChange`. Native textarea values use LF line endings. `editor.focus()` focuses the text input.

## Verify changes

Run `node --test tests/ui-data.test.mjs`. The browser suite needs Playwright and Chromium, and skips when the Playwright package is absent. Set `UI_ENGINE=webkit` for WebKit or `UI_BROWSER` to a compatible browser executable. The tests serve fixtures through Playwright request interception, with external scripts and styles restricted to the fixture origin. Run `tsc --strict --noEmit --target ES2022 --module esnext --lib ES2022,DOM tests/types/ui-data.ts` to check both global declarations.
