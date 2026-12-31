# Capillary UI

Capillary UI is an optional set of desktop components for local HTML pages. Try the [Ledger cashbook](../examples/ledger) with `./capillary run examples/ledger`. It pairs native search, export and appearance controls with a resizable workspace, a tree, a transaction grid and keyboard commands.

## Add individual components

From a Capillary project, install one or more components. Use `--project ../MyApp` to select another project.

```sh
capillary ui add sidebar file-explorer command-palette
capillary ui add data-grid code-editor chart window-chrome form
```

The command copies editable sources into `capillary-ui/` under the configured frontend. In Capillary Vite starters it uses `ui/capillary-ui/` so rebuilding `web/` keeps your sources. Commit the copied files. Repeated adds keep identical files and stop before writing if a requested file differs. Move edited files aside and merge your changes when upgrading. The command leaves your entry point, dependencies and permissions alone.

Each component includes a classic script, stylesheet and TypeScript declaration. Load the core pair once and add the matching pair for each component. Use a dedicated empty element for each control except the two-panel sidebar. Every factory returns a control with `destroy()` for cleanup.

### Vanilla HTML and JavaScript

After the first command above, put these tags in your HTML and give the workspace a bounded height in your stylesheet, for example `#workspace { height: 80vh; }`.

```html
<link rel="stylesheet" href="capillary-ui/ui.css">
<link rel="stylesheet" href="capillary-ui/sidebar.css">
<link rel="stylesheet" href="capillary-ui/file-explorer.css">
<link rel="stylesheet" href="capillary-ui/command-palette.css">
<script defer src="capillary-ui/ui.js"></script>
<script defer src="capillary-ui/sidebar.js"></script>
<script defer src="capillary-ui/file-explorer.js"></script>
<script defer src="capillary-ui/command-palette.js"></script>
<script defer src="workspace.js"></script>
<div id="commands"></div>
<div id="workspace">
  <div id="files"></div>
  <main><h1 id="filename">Choose a file</h1></main>
</div>
```

In `workspace.js`, supply the files and commands your app supports.

```js
CapillaryUI.theme();
const byId = id => document.getElementById(id);
const sidebar = CapillarySidebar(byId("workspace"), {
  label: "Project files", size: 240, min: 140, max: 420, reserve: 280,
});
const files = CapillaryFileExplorer(byId("files"), {
  label: "Project files", expanded: ["src"],
  nodes: [{ id: "src", label: "src", children: [{ id: "main", label: "main.blood" }] }],
  onActivate(node) { byId("filename").textContent = node.label; },
});
const commands = CapillaryCommandPalette(byId("commands"), {
  commands: [
    { label: "Toggle files", keywords: "sidebar folders", run: sidebar.toggle },
    { label: "Reset width", run: () => sidebar.resize(240) },
  ],
});
```

- Drag the separator, use the width buttons or focus the separator and press Left or Right. Double-click resets the width. The rail stays available when collapsed. Use `collapse()`, `expand()`, `toggle()`, `collapsed`, `size` or the `onToggle(collapsed)` callback. The optional `collapsed: true` starts closed.
- The explorer uses the virtual tree below. Give each entry a unique string ID. Use `files.set(nodes, selectedId)` to refresh, `files.select(id)` to move to a visible entry and `files.selected` to read it. Opening a folder expands its children. The app supplies the data and handles file access.
- The launcher and Command+K or Ctrl+K open the same palette. Filter by label or keywords, use arrows and Enter, or press Escape to dismiss. Pass `shortcut: false` to use only the launcher and `commands.open()`.

### Large grids and source files

Load the `data-grid` and `code-editor` pairs. Give `#orders` and `#source` a height, for example `420px`. Here the grid reads rows on demand and the editor opens a short local document.

```js
const grid = CapillaryDataGrid(document.getElementById("orders"), {
  label: "Orders", rowCount: 1_000_000,
  getRow: i => ({ id: i + 1, status: i % 3 ? "Ready" : "Pending" }),
  columns: [
    { key: "id", label: "ID", width: 108, align: "end" },
    { key: "status", label: "Status", editable: true },
  ],
  onEdit(index, key, value) { console.log(index, key, value); },
});
const editor = CapillaryCodeEditor(document.getElementById("source"), {
  label: "Source", language: "javascript", minimap: true,
  value: "const greeting = 'Hello';", onChange: text => console.log(text.length),
});
```

Supply `rows` for an in-memory array or use a synchronous `getRow(sourceIndex)`. Sorting and filtering can read the entire data set. Use the search field and column headers or await `grid.filter(text)` and `grid.sort(key, "asc")`. Navigate with arrows, Home, End and Page keys. Double-click or press F2 to edit. Persist edits in `onEdit` using the original row index. See [grid types](../ui/data-grid.d.ts) for parsers, formatting and selection.

The editor supports JavaScript, TypeScript, JSON, Blood, Python and plain text. Use Command+F or Ctrl+F to find text, Enter or Shift+Enter to cycle and Escape to dismiss. Read and replace text with `editor.getValue()` and `editor.setValue(text)`. See [editor types](../ui/code-editor.d.ts) for read-only mode and minimap options.

### Live charts

Load the `chart` pair. Append finite samples in time order from your app's event handler.

```js
const latency = CapillaryChart(document.getElementById("latency"), {
  label: "Latency", capacity: 120, type: "line", format: n => n + " ms",
});
latency.append({ label: "12:00", value: 42 });
latency.append({ label: "12:01", value: 34 });
```

The chart batches appends into one redraw per animation frame and keeps the newest `capacity` points, default 120. Pause freezes the displayed series so you can inspect it with the pointer or arrow keys while new samples arrive. Resume shows the latest window. Use `pause()`, `resume()`, `paused` or `set(points, "bar")`. Unsubscribe from your event source before destroying the chart.

### Window controls

Load the `window-chrome` pair and grant the calling window [`.Window`](renderer.md) in Blood.

```js
const chromeBar = CapillaryWindowChrome(document.getElementById("titlebar"), {
  title: "Project", onError: error => console.warn(error),
});
chromeBar.setTitle("Budget.csv");
```

The buttons call the current window's native `minimize`, `zoom` and `close` methods. Double-clicking the label also zooms. The initial label is local. Calling `setTitle` also updates the native title when available. Missing methods disable the corresponding buttons. Rejections appear in the error region. Pass `controls: { minimize, zoom, close, setTitle }` for custom actions. These controls live in the webview. Configure native decorations and drag areas separately using the [hybrid window settings](hybrid.md).

### Inline forms

Load the `form` pair. Use a div as the host. Required fields, type constraints and synchronous validators run before the submission callback.

```js
const profile = CapillaryForm(document.getElementById("profile"), {
  title: "Profile", submit: "Save profile",
  fields: [{
    name: "email", label: "Email", type: "email", required: true, autocomplete: "email",
    validate: value => value.endsWith("@example.com") ? "" : "Use your work email.",
  }, { name: "team", label: "Team", options: ["Studio", "Operations"] }],
  async onSubmit(values) { await capillary.invoke("profile.save", values); },
});
```

Implement `profile.save` before using that example. Field names must be unique. Each validator receives the field string and all current values. Errors are associated with inputs and focus moves to the first invalid field. While saving, duplicate submissions are blocked. Rejections preserve the draft and announce the error. Set `success` to customize the confirmation, await `profile.submit()` for a boolean result or use `profile.reset()` to restore initial values. For a modal, see [Forms and dialogs](#forms-and-dialogs).

## Vite and framework adapters

Capillary detects the framework in its Vite starters. Override the adapter with `--framework vanilla|react|vue|svelte|solid`. Install the component first, for example `capillary ui add chart`. In each starter, create `ui/latency.js` with the shared imports and options below. Include the copied declarations in your TypeScript project.

```js
import "./capillary-ui/ui.css";
import "./capillary-ui/ui.js";
import "./capillary-ui/chart.css";
import "./capillary-ui/chart.js";

CapillaryUI.theme();
export const options = { label: "Latency", points: [{ label: "Start", value: 14 }] };
export const ready = chart => chart.append({ label: "Loaded", value: 19 });
```

The adapters mount a factory on an element, pass its control to an optional ready callback and call `destroy()` on unmount. Keep the host mounted for the component lifetime. Use the control's methods to update data.

### Vanilla Vite

```js
import { options, ready } from "./latency.js";
const chart = CapillaryChart(document.querySelector("main"), options);
ready(chart);
// Call chart.destroy() before removing its host.
```

### React

Keep the factory, options and callback stable between renders. Changing any of them remounts the control.

```jsx
import React from "react";
import { options, ready } from "./latency.js";
import { useCapillary } from "./capillary-ui/react.js";

export function Latency() {
  const ref = useCapillary(CapillaryChart, options, ready);
  return <div ref={ref} />;
}
```

### Vue

```vue
<script setup>
import { options, ready } from "./latency.js";
import { useCapillary } from "./capillary-ui/vue.js";
const host = useCapillary(CapillaryChart, options, ready);
</script>
<template><div ref="host"></div></template>
```

### Svelte

```svelte
<script>
  import { options, ready } from "./latency.js";
  import { attachCapillary } from "./capillary-ui/svelte.js";
</script>
<div {@attach attachCapillary(CapillaryChart, options, ready)}></div>
```

For Svelte before 5.29, import the `capillary` action and use `<div use:capillary={[CapillaryChart, options, ready]}></div>`.

### Solid

```jsx
import { options, ready } from "./latency.js";
import { useCapillary } from "./capillary-ui/solid.js";

export function Latency() {
  let host;
  useCapillary(() => host, CapillaryChart, options, ready);
  return <div ref={host} />;
}
```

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

Run `python3 tests/ui_kit_test.py` and `node --test tests/ui-kit.test.mjs` for offline installation and script checks. To exercise the controls in Chrome and build all five Vite starters, run the following from the SDK checkout. The optional browser tests install the locked starter dependencies in temporary projects.

```sh
npm install --prefix build/ui-check playwright-core axe-core
CAPILLARY_UI_CHROME=/path/to/chrome CAPILLARY_UI_VITE=1 node --test tests/ui-kit.test.mjs
```

Run `node --test tests/ui.test.mjs` to exercise large data sets, offline loading, the Ledger model and the checked-in UI copy. Run `./capillary smoke examples/ledger --minimum --appearance dark` to exercise the components in the system webview. When updating the library in this repository, refresh the three matching files in [Ledger's frontend](../examples/ledger/web/capillary-ui) before running the tests.
