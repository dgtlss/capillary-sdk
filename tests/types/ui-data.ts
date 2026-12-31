/// <reference path="../../ui/data-grid.d.ts" />
/// <reference path="../../ui/code-editor.d.ts" />

const host = document.createElement("div");
const grid = CapillaryDataGrid(host, {
  label: "Orders", rowCount: 1_000_000,
  getRow: i => ({ id: i + 1, name: "Order " + (i + 1) }),
  columns: [
    { key: "id", label: "ID", width: 108, align: "end", format: value => value.toFixed() },
    { key: "name", label: "Name", editable: true, format: value => value.trim() },
  ],
  onEdit(index, key, value) { console.log(index, key, value); },
});
grid.select(0, "name");
grid.sort("id", "desc").then(() => grid.filter("12"));
// @ts-expect-error Sorting requires a source column key.
grid.sort("missing");
const other = CapillaryDataGrid(host, {
  label: "Items", rows: [{ quantity: 3 }],
  columns: [{ key: "quantity", label: "Quantity", editable: true, parse: Number }],
});
other.scrollTo(0);
other.destroy();
const editor = CapillaryCodeEditor(host, {
  label: "Source", language: "blood", onChange: value => value.trim(),
});
editor.setValue(editor.getValue());
const hits: number = editor.find("fn");
// @ts-expect-error The editor only supports built-in languages.
CapillaryCodeEditor(host, { language: "unknown" });
