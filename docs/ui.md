# Capillary UI

Capillary UI is an optional set of desktop components for local HTML pages. Try the [Ledger cashbook](../examples/ledger) with `./capillary run examples/ledger`. It pairs native search, export and appearance controls with a resizable workspace, a tree, a transaction grid and keyboard commands.

## Add individual components

Capillary 1.4 includes 94 controls in nine collections. The [component reference](ui-components.md) explains how to run the additional examples offline. Existing projects can keep their core files when adding controls.

Run `capillary ui list` anywhere to browse the controls by group. Add `--json` for tooling. From a Capillary project, install one or more components. Use `--project ../MyApp` to select another project.

```sh
capillary ui add sidebar file-explorer command-palette
capillary ui add data-grid code-editor chart window-chrome form
capillary ui add tabs toolbar context-menu combobox
capillary ui add property-inspector color-picker task-list notifications
```

The command copies editable sources into `capillary-ui/` under the configured frontend. In Capillary Vite starters it uses `ui/capillary-ui/` so rebuilding `web/` keeps your sources. Commit the copied files. Repeated adds keep identical files and stop before writing if a requested file differs. Move edited files aside and merge your changes when upgrading. The command leaves your entry point, dependencies and permissions alone.

Each component includes a classic script, stylesheet and TypeScript declaration. Load the core pair once and add the matching pair for each component. Use a dedicated empty element for each control except the two-panel sidebar. Every factory returns a control with `destroy()` for cleanup.

### Collections and icons

Use the lowercase collection name as a shortcut. You can combine collections and individual controls. Repeated names install once.

| Collection | Includes |
| --- | --- |
| `basics` | Everyday fields, buttons, lists and tables |
| `layout` | Cards, panels, resizable panes and icons |
| `forms` | Grouping, dates, currency, masks, autocomplete, multiple selection and files |
| `overlays` | Dialogs, drawers, sheets, popovers, tooltips and dropdown menus |
| `navigation` | Tabs, sidebars, menus, breadcrumbs, steppers and pagination |
| `commands` | Toolbars, palettes, context menus, button groups and shortcut recording |
| `feedback` | Notifications, progress, loading and empty states, avatars and timelines |
| `data` | Charts, grids, editors, virtual lists, trees, logs, JSON and diffs |
| `desktop` | Workspace, settings, file management, terminal, menus and tray companions |

```sh
capillary ui add basics overlays date-picker
capillary ui add icon/search icon/save
capillary ui add card accordion --unstyled
```

Run `capillary ui list` to see the SVG names. Installing `icon` includes the entire library. Installing `icon/search` includes the factory and just that asset. Load the core and icon pairs, then use `CapillaryIcon(host, { src: "capillary-ui/icons/search.svg", label: "Search" })`. In Vite use `import search from "./capillary-ui/icons/search.svg"` and pass `src: search`. Omit the label for decorative icons inside a labelled action.

Use `--unstyled` for JavaScript and declarations without stylesheets. Existing stylesheets stay in place. Supply your own layout, focus indicators, visually hidden text styles and dimensions, especially for virtualised and positioned controls. Controls can still compute geometry in JavaScript.

### Theme editor and runtime themes

Choose a component in the [gallery](https://usecapillary.com/ui#button), open **Theme editor**, adjust the colour, density, radius and type size, then download the CSS. Load it after the kit styles and call `CapillaryUI.theme()`. The CSS includes the chosen platform metrics. Pass the same platform to `theme` when previewing platform-specific behaviour.

For runtime changes run `capillary ui add theme` and load `capillary-ui/design.js` after `ui.js`. This optional helper works with an existing core.

```js
const appearance = {
  platform: "macos", density: "compact", accent: "#316aea", radius: 6, fontSize: 14,
};
CapillaryTheme.apply({ ...appearance, mode: "system" });
const stylesheet = CapillaryTheme.css(appearance);
```

Modes are light, dark and system. Platforms are macos, windows, linux and generic. Density can be compact, standard or comfortable. Radius accepts 0–24 pixels and font size accepts 12–22 pixels. The kit derives light and dark accent shades for contrast against its stock panels. Check contrast again if you override those surfaces. `CapillaryTheme.reset()` restores the previous inline values and retains the selected mode and platform.

### Vanilla HTML and JavaScript

After installing `sidebar file-explorer command-palette`, put these tags in your HTML and give the workspace a bounded height in your stylesheet, for example `#workspace { height: 80vh; }`.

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

### Basic controls

Install all twelve controls with `capillary ui add basics`, or pick just the ones you need with `capillary ui add input select button`. Load `ui.css` and `ui.js` first. For input, textarea or select, the CLI also copies `field.css`, `field.js` and the shared declarations. Load that pair once before the individual components, including when using Vite imports.

This example adds jobs to a print queue. Put the following in your HTML after installing the basics.

```html
<link rel="stylesheet" href="capillary-ui/ui.css">
<link rel="stylesheet" href="capillary-ui/field.css">
<link rel="stylesheet" href="capillary-ui/input.css">
<link rel="stylesheet" href="capillary-ui/select.css">
<link rel="stylesheet" href="capillary-ui/button.css">
<link rel="stylesheet" href="capillary-ui/table.css">
<link rel="stylesheet" href="capillary-ui/list.css">
<script defer src="capillary-ui/ui.js"></script>
<script defer src="capillary-ui/field.js"></script>
<script defer src="capillary-ui/input.js"></script>
<script defer src="capillary-ui/select.js"></script>
<script defer src="capillary-ui/button.js"></script>
<script defer src="capillary-ui/table.js"></script>
<script defer src="capillary-ui/list.js"></script>
<script defer src="print.js"></script>
<form id="print">
  <div id="title"></div>
  <div id="paper"></div>
  <div id="add"></div>
</form>
<div id="queue"></div>
<div id="printers"></div>
```

In `print.js`, let the browser validate the form and collect named values. Each job stays in memory until the page closes.

```js
CapillaryUI.theme();
const slot = id => document.getElementById(id);
const printForm = slot("print");
const titleField = CapillaryInput(slot("title"), {
  label: "Document", name: "document", required: true,
  validate: text => text.trim() ? "" : "Enter a document name.",
});
const paper = CapillarySelect(slot("paper"), {
  label: "Paper size", name: "paper", value: "A4", items: ["A3", "A4", "A5"],
});
const addJob = CapillaryButton(slot("add"), {
  label: "Add to queue", variant: "primary", type: "submit",
});
const queue = CapillaryTable(slot("queue"), {
  label: "Print queue", rows: [], empty: "No jobs yet",
  columns: [
    { key: "document", label: "Document", sortable: true },
    { key: "paper", label: "Size" },
    { key: "printer", label: "Printer" },
  ],
});
const printers = CapillaryList(slot("printers"), {
  label: "Printer", value: "Office",
  items: [{ id: "Office", label: "Office" }, { id: "Studio", label: "Studio" }],
  onChange: id => addJob.setLabel("Queue for " + id),
});
const printJobs = [];
printForm.addEventListener("submit", event => {
  event.preventDefault();
  const data = new FormData(printForm);
  printJobs.push({ document: data.get("document").trim(), paper: data.get("paper"), printer: printers.value });
  queue.set(printJobs);
  printForm.reset();
  titleField.focus();
});
```

For fields, `set(value)` updates silently and `onChange` handles user edits. Use `setDisabled(true)` to disable a field and `focus()` to move focus. Input, textarea and select expose the native `element` and a string `value`. A validator returns an error message or an empty string. Errors appear on blur, attempted submission or `validate()`.

| Component | How to use it |
| --- | --- |
| `CapillaryInput` | Choose text, email, password, search, tel, URL, number, date, time or datetime-local with `type`. Use lowercase values. |
| `CapillaryTextarea` | Pass `rows` for the initial height and `maxLength` to limit edits. |
| `CapillarySelect` | Use strings or unique `{ value, label, disabled }` items. A placeholder reserves the empty string. |
| `CapillaryLabel` | Supply `{ text, htmlFor }` for an existing native field ID. Set `required` on the field for validation. Capillary fields already include a label. |
| `CapillaryCheckbox` | Use `checked` for the boolean state. The browser submits the named value when checked. |
| `CapillarySwitch` | Apply a setting immediately with `onChange(checked)`. |
| `CapillaryRadioGroup` | Supply a shared `name` and distinct `{ value, label }` items. Use the arrows to move between enabled choices. |
| `CapillarySlider` | Pass numeric `min`, `max`, `step` and `value`. The displayed number follows the native range input. |
| `CapillaryButton` | Choose default, primary, quiet or danger with `variant`. The default type is button. Use `setBusy(true)` and a `busyLabel` while saving. |
| `CapillaryBadge` | Call `set("Saved", "success")` to change text and tone. Other tones are neutral, info, warning and danger. |
| `CapillaryTable` | Use a native table for small datasets. Sort raw values with `sort(key, "asc")`, format cells with `format(value, row)` and read `rows` in display order. Use the [data grid](#large-grids-and-source-files) for virtualisation or editing. |
| `CapillaryList` | Pass `ordered: true` for numbering. Add `onChange` to enable single selection. `select(id)` returns false for unavailable items. |

### Document tabs, toolbars and context menus

Install `tabs toolbar context-menu`. Load the three script and stylesheet pairs after the core. Give the controls empty hosts named `documents`, `tools` and `actions`. This example keeps a draft mounted while the user views another tab.

```js
const draft = document.createElement("textarea");
draft.setAttribute("aria-label", "Notes");
const documents = CapillaryTabs(document.getElementById("documents"), {
  label: "Documents", items: [
    { id: "notes", label: "Notes", content: draft },
    { id: "brief", label: "Brief", content: "Prepare the cover", closable: true },
  ],
});
const tools = CapillaryToolbar(document.getElementById("tools"), {
  label: "Notes", items: [
    { id: "edit", label: "Edit notes", run() { documents.select("notes"); draft.focus(); } },
    { id: "wrap", label: "Wrap", pressed: true, run(on) { draft.wrap = on ? "soft" : "off"; } },
  ],
});
const actions = CapillaryContextMenu(document.getElementById("actions"), {
  label: "Note actions", trigger: "Actions", target: draft,
  items: [{ label: "Select all", run() { documents.select("notes"); draft.select(); } }],
});
```

- Use arrows, Home and End to move between tabs or enabled tools. `documents.add(item)` opens and selects a unique ID. Read `documents.value` or call `select(id)`. A close button or Delete calls `close(id)` on closable tabs. Closing the last one leaves the value undefined. `dirty` indicates unsaved changes. Save drafts in the app before enabling close. `onClose(id)` runs after removal.
- A toolbar item with `pressed` toggles and passes its new state to `run`. Call `tools.setPressed(id, value)` or `tools.setDisabled(id, value)` to sync application state.
- The menu opens from the trigger, a context click or Shift+F10 on the target. Set a target only where you intend to replace the system context menu. Arrow keys and typing a first letter navigate actions. Escape dismisses the menu. Call `actions.open()` and `actions.close()` directly if needed. A `hint` displays text without registering a shortcut.

### Combobox, property inspector and colour picker

Install `combobox property-inspector color-picker`. Use dedicated hosts named `font`, `properties` and `ink`. Here the settings apply to the draft above.

```js
const font = CapillaryCombobox(document.getElementById("font"), {
  label: "Typeface", value: "system-ui",
  items: [
    { id: "system-ui", label: "System", keywords: "sans" },
    { id: "monospace", label: "Monospace", keywords: "code" },
  ],
  onChange(id) { draft.style.fontFamily = id; },
});
const properties = CapillaryPropertyInspector(document.getElementById("properties"), {
  label: "Text properties",
  groups: [{ label: "Typography", fields: [
    { name: "size", label: "Size", type: "number", value: 18, min: 10, max: 96 },
    { name: "bold", label: "Bold", type: "checkbox", value: false },
  ] }],
  onChange() { applyType(); },
});
const ink = CapillaryColorPicker(document.getElementById("ink"), {
  label: "Text colour", value: "#145eba", presets: ["#145eba", "#ba1545", "#007459"],
  onChange(hex) { draft.style.color = hex; },
});
function applyType() {
  draft.style.fontSize = properties.values.size + "px";
  draft.style.fontWeight = properties.values.bold ? "bold" : "normal";
}
applyType();
draft.style.color = ink.value;
draft.style.fontFamily = font.value;
```

- The combobox filters labels and keywords. Enter selects an enabled match and Escape restores the current label. `font.select(id)` returns false for a missing or disabled ID. `font.set(items)` keeps a valid selection, otherwise `font.value` becomes undefined.
- Group fields by section with unique names. `text` and `select` fields return strings. Supply `options` for a select. Numbers support `min`, `max` and `step`. Checkboxes return booleans. `onChange(name, value)` runs after a valid edit. Invalid input leaves the last valid value intact.
- The picker accepts six-digit hex strings and normalizes them to lowercase. Use the system picker, presets, hex input or RGB channels. Escape restores an invalid draft. `ink.set(hex)` and `properties.reset()` update the controls silently. Reapply their values to the document as needed.

### Task progress and notifications

Install `task-list notifications` and create hosts named `jobs` and `updates`. The controls work offline. To connect them to real workers, first [enable background tasks](tasks.md#enable-tasks) and grant the window `indexFiles`. Run this example in the same page as the notes editor.

```js
const updates = CapillaryNotifications(document.getElementById("updates"), {
  label: "Updates", limit: 3,
});
let task;
const jobs = CapillaryTaskList(document.getElementById("jobs"), {
  label: "Background jobs",
  onCancel() { task?.cancel(); },
  onRetry() { indexNotes(); },
});
async function indexNotes() {
  if (task) return;
  const job = { id: "notes", label: "Index notes" };
  jobs.upsert({ ...job, state: "running" });
  try {
    task = capillary.tasks.run("indexFiles", {
      directory: [new File([draft.value], "notes.txt")],
      onProgress(percent) { jobs.upsert({ ...job, state: "running", progress: percent / 100 }); },
    });
    const index = await task;
    await index.close();
    jobs.upsert({ ...job, state: "done" });
    updates.show({ message: "Notes indexed", kind: "success", duration: 4000 });
  } catch (error) {
    jobs.upsert({ ...job, state: error.code === "cancelled" ? "cancelled" : "failed",
      detail: error.message });
  } finally {
    task = undefined;
  }
}
```

Call `indexNotes()` to start. This example closes the index after building it. For search, keep it until the final query. `jobs.upsert(item)` replaces a single row by ID. Omit progress for indeterminate work or pass a fraction from 0 to 1. Use `jobs.items` for a snapshot and `jobs.remove(id)` to delete a row. Your callbacks control the actual work.

Notifications stay in the page and require no OS grant. Choose `info`, `success` or `error`. Messages persist by default. A positive duration in milliseconds pauses during hover and focus. An optional `action: { label, run }` can undo an operation. Keep the ID from `show()` and call `dismiss(id)` after the action, or `clear()` to remove all notices. Cancel pending work and call each control's `destroy()` before unmounting the page.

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

Run `python3 tests/ui_catalog.py` to mount and dispose the component reference examples in a desktop webview. Run `python3 tests/ui_workspace.py` to install the basics and eight workspace controls in a temporary project and exercise the examples above in a desktop webview. Run `python3 tests/ui_kit_test.py` and `node --test tests/ui-kit.test.mjs` for offline installation and script checks. To exercise the controls in Chrome and build all five Vite starters, run the following from the SDK checkout. The optional browser tests install the locked starter dependencies in temporary projects.

```sh
npm install --prefix build/ui-check playwright-core axe-core
CAPILLARY_UI_CHROME=/path/to/chrome CAPILLARY_UI_VITE=1 node --test tests/ui-kit.test.mjs
```

Run `node --test tests/ui.test.mjs` to exercise large data sets, offline loading, the Ledger model and the checked-in UI copy. Run `./capillary smoke examples/ledger --minimum --appearance dark` to exercise the components in the system webview. When updating the library in this repository, refresh the three matching files in [Ledger's frontend](../examples/ledger/web/capillary-ui) before running the tests.
