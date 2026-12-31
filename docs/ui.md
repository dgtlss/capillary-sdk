# Capillary UI

Capillary UI is an optional set of desktop components for local HTML pages. Try the [Ledger cashbook](../examples/ledger) with `./capillary run examples/ledger`. It pairs native search, export and appearance controls with a resizable workspace, a tree, a transaction grid and keyboard commands.

## Add it to an app

From the SDK checkout, run `./capillary ui ../MyApp`. The command copies [ui.js](../ui/ui.js), [ui.css](../ui/ui.css) and [ui.d.ts](../ui/ui.d.ts) into a new `capillary-ui` directory inside the project's configured frontend. It leaves existing directories untouched. Commit the three files with your app. If a bundler replaces that directory on every build, keep the files in your bundler's static assets and copy them into the output as part of the build.

Load the stylesheet before your app's overrides. Load the deferred classic script before your own script.

```html
<link rel="stylesheet" href="capillary-ui/ui.css">
<script defer src="capillary-ui/ui.js"></script>
<script defer src="main.js"></script>
<main id="workspace">
  <nav aria-label="Folders"><div id="folders"></div></nav>
  <section aria-label="Files"><div id="files"></div></section>
</main>
```

Give the viewport a bounded height in an external stylesheet.

```css
body { margin: 0; }
#workspace, #folders, #files { height: 100vh; }
```

Use the global `CapillaryUI` from your external script. Include `capillary-ui/ui.d.ts` in a TypeScript project to type the same global.

```js
const ui = CapillaryUI;
ui.theme();
const layout = ui.split(document.querySelector("#workspace"), {
  label: "Folder width", size: 220, min: 160, reserve: 320,
});
const files = ui.table(document.querySelector("#files"), {
  label: "Files",
  rows: [{ name: "Budget.csv", folder: "studio" }],
  columns: [{ label: "Name", render: file => file.name }],
  onActivate: file => console.log(file.name),
});
const folders = ui.tree(document.querySelector("#folders"), {
  label: "Folders",
  nodes: [{ id: "studio", label: "Studio", children: [{ id: "archive", label: "Archive" }] }],
  expanded: ["studio"],
  onSelect: folder => files.set(folder.id === "studio" ? [{ name: "Budget.csv", folder: "studio" }] : []),
});
const commands = ui.palette({ commands: [
  { label: "Reset folder width", run: () => layout.resize(220) },
  { label: "Select Studio", run: () => folders.select("studio") },
] });
```

The components work offline without a bridge, npm, a compiler or a network grant. They use DOM nodes and individual CSS properties under Capillary's default content security policy. Text labels and string cell results are inserted as text. Return a fresh, trusted Node for custom rendering. Keep untrusted input out of CSS column definitions and executable callbacks.

## Workspace and navigation

Call `theme()` on startup. The default follows the system colour scheme and reads the platform from `capillary.app.platform` when available. Call `theme("dark")`, `theme("light")` or `theme("system")` to change it. The optional second argument selects `macos`, `linux`, `windows` or `generic` metrics. Put overrides for `--cui-accent`, `--cui-on-accent`, `--cui-selection` and the other [CSS tokens](../ui/ui.css) on the themed root. Theme the document element to include dialogs mounted in the body.

Each split, tree, table, grid, palette, chart, segmented control and reorder list has a `destroy()` method. Use it before unmounting to release listeners and observers. Use dedicated empty containers for the controls and a parent with exactly two children for a split.

| Component | Operation |
| --- | --- |
| `split` | Drag the vertical separator or focus it and use Left and Right. Shift increases the step. Home and End reach the bounds. Enter or a double-click restores the initial size. `size` reports the first pane's width in pixels. `reserve` leaves space for the second. Expose `resize(pixels)` through buttons or the palette for a pointer alternative. |
| `tree` | Supply unique string IDs and optional children. Up and Down select visible nodes. Right expands or enters a branch. Left collapses or selects its parent. Click or Enter activates. `select(id)` returns false for a missing or collapsed descendant. `selected` exposes the current node. `set(nodes, selectedId)` replaces the tree. |
| `table` | Supply columns with a label, render function and optional CSS grid track width. `set(rows, selectedIndex)` replaces the data. `select(index)` moves selection. The zero-based `index` is −1 for an empty table. Use Up, Down, Home, End or Page Up and Page Down. Click, Enter or Space activates the selected row. |
| `palette` | Use Command+K or Ctrl+K, or call `open()`. Filter by words in the label and keywords. Up and Down cycle results. Enter runs the highlighted command. Escape dismisses. A hint is display text. Bind app shortcuts separately. Pass `shortcut: false` to disable the global listener. |

The tree, table and grid render the visible rows, four extra on each side and the active descendant. The row height defaults to 34 CSS pixels and must be at least 24. Use single-line cells and keep interactive controls outside recycled rows. Supply filtered data. The components hold data in memory, and tree expansion flattens the expanded branches. Virtualization limits DOM work and does not stream data from disk.

## Sortable grids and cell editors

In the files example above, replace the table with a grid to add cell navigation. The editor callback supplies a fresh draft for the selected record.

```js
const files = ui.grid(document.querySelector("#files"), {
  label: "Files, press F2 to rename", rows: [{ name: "Budget.csv", folder: "studio" }],
  sort: { column: 0, direction: "ascending" },
  columns: [
    {
      label: "Name", render: file => file.name,
      compare: (a, b) => a.name.localeCompare(b.name),
      editor: file => ({
        title: "Rename file",
        field: { label: "Name", value: file.name, required: true, maxLength: 80 },
        onSubmit(name) {
          const index = files.rows.indexOf(file);
          const next = files.rows.slice();
          next[index] = { ...file, name };
          files.set(next, index);
        },
      }),
    },
    { label: "Folder", render: file => file.folder },
  ],
});
```

- **Sort** by supplying a numeric comparator on any table or grid column. Tab to its header button and press Enter or Space, click it or call `files.sort(0)`. A new column starts ascending and subsequent activations reverse it. To force a direction, call `files.sort(0, "descending")`. The active header exposes `aria-sort`. Read `files.order` for the current column and direction.
- **Select** with the same keys as a table. Left and Right move between visible grid cells. The grid keeps the selected record when sorting a copy of your data. Read `files.selected` for the record and `files.rows` for display order, including when exporting. The `index` property, `select(index)` and callbacks use zero-based display positions. The optional index in `set(next, index)` identifies a row in the incoming array before sorting. Omit it to select the first displayed row.
- **Edit** with F2 or call `files.edit(columnIndex)` from a button. A column without an editor is read-only. By default, clicking a cell or pressing Enter or Space opens its editor. Provide an `onActivate` handler to run a row action instead. The example updates memory only. For durable changes, await your write in `onSubmit` before replacing the data. An exception keeps the editor open. Escape cancels the draft and returns focus.

Call `ui.editor({ title, field, onSubmit })` directly for a single-field dialog. Its callback receives a string. The field takes the same options as a form field, omitting `name`. Use `type: "textarea", rows: 5` for a multiline note, `options` for a choice or `type: "date"` for a calendar input.

## Charts and segmented controls

Give the chart container a height in your stylesheet, for example `#flow { height: 120px; }`. Put the segmented control in a separate empty container.

```js
const points = [{ label: "Mon", value: -40 }, { label: "Tue", value: 90 }];
const flow = ui.chart(document.querySelector("#flow"), {
  label: "Daily cash flow", points, type: "bar", format: n => n + " GBP",
});
const mode = ui.segmented(document.querySelector("#mode"), {
  label: "Chart style", items: ["Bars", "Line"],
  onChange: item => flow.set(points, item === "Bars" ? "bar" : "line"),
});
```

Pass finite values in display order. Points are equally spaced and the scale includes zero. `set(points, type)` replaces the series, selecting the last point. The default style is `line`. An empty array displays the `empty` message. Focus the chart and use arrow keys, Home or End to inspect the exact label and formatted value, or point at a sample. The slider represents the inspected position. The segmented control uses native same-name radio inputs. Supply distinct text labels and an optional initial `value`.

## Drag and drop

```js
const order = ui.reorder(document.querySelector("#order"), {
  label: "Folder order", items: [{ name: "Studio" }, { name: "Archive" }],
  name: folder => folder.name,
  onChange: items => console.log(items.map(item => item.name)),
});
```

Drag a row onto another row to take its position. The two labelled buttons on each row move it up or down one place. With either button focused, Alt+Up and Alt+Down also work. A status message announces the new position. The control provides the new order as a copy through `onChange` and `order.items`. Persist it in your app if needed. Only drags from the same list can move an item.

## Forms and dialogs

```js
const modal = CapillaryUI.form({
  title: "Rename folder",
  fields: [{
    name: "name", label: "Folder name", required: true, maxLength: 60,
    validate: value => value.trim() ? "" : "Enter a name.",
  }],
  submit: "Rename",
  async onSubmit(values) {
    await capillary.invoke("folder.rename", values.name.trim());
  },
});
```

Declare and implement the example's `folder.rename` command in Blood before using it. Each field returns a string. Provide `options` for a select or a supported input `type`. Native constraints run first. A validator returns a message on failure. During an asynchronous save the form prevents duplicate submissions and dismissal. A rejected promise leaves the draft open and announces its error. Use `fields: []`, `description` and `danger: true` for a destructive confirmation.

For custom content, pass a Node to `dialog({ title, content })`. Both functions return the open HTML dialog element. Supply a close button that calls `modal.close()`. Escape uses native cancellation unless `onCancel` returns false. Closing removes the dialog and returns focus to the opener when it still exists.

## Verify changes

Run `node --test tests/ui.test.mjs` to exercise large data sets, offline loading, the Ledger model and the checked-in UI copy. Run `./capillary smoke examples/ledger --minimum --appearance dark` to exercise the components in the system webview. When updating the library in this repository, refresh the three matching files in [Ledger's frontend](../examples/ledger/web/capillary-ui) before running the tests.
