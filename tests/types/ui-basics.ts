/// <reference path="../../ui/input.d.ts" />
/// <reference path="../../ui/textarea.d.ts" />
/// <reference path="../../ui/select.d.ts" />
/// <reference path="../../ui/label.d.ts" />
/// <reference path="../../ui/checkbox.d.ts" />
/// <reference path="../../ui/switch.d.ts" />
/// <reference path="../../ui/radio-group.d.ts" />
/// <reference path="../../ui/slider.d.ts" />
/// <reference path="../../ui/button.d.ts" />
/// <reference path="../../ui/badge.d.ts" />
/// <reference path="../../ui/list.d.ts" />
/// <reference path="../../ui/table.d.ts" />
export {};

const host = () => document.createElement("div");
const input = CapillaryInput(host(), { label: "Title", name: "title", type: "text",
  validate: value => value.trim() ? "" : "Required" });
const textarea = CapillaryTextarea(host(), { label: "Notes", rows: 3 });
textarea.element.setSelectionRange(0, 1);
const select = CapillarySelect(host(), { label: "Paper", items: ["A3", { label: "Small", value: "A5" }] });
select.element.selectedIndex = 1;
const label = CapillaryLabel(host(), { text: "Printer", htmlFor: "printer" });
const badge = CapillaryBadge(host(), { text: "Ready", tone: "success" });
const button = CapillaryButton(host(), { label: "Print", type: "submit", onClick(event) {
  if (!input.validate()) event.preventDefault();
} });
const checkbox = CapillaryCheckbox(host(), { label: "Colour", checked: false });
const toggle = CapillarySwitch(host(), { label: "Auto", onChange: enabled => checkbox.set(enabled) });
const layout = CapillaryRadioGroup(host(), { label: "Layout", items: [{ value: "p", label: "Portrait" }] });
const slider = CapillarySlider(host(), { label: "Size", onChange: size => badge.set(size.toFixed(0)) });
const table = CapillaryTable(host(), {
  label: "Queue", rows: [{ pages: 2, title: "Map" }],
  columns: [{ key: "pages", label: "Pages", sortable: true, format: pages => pages.toFixed(0) }],
});
table.sort("pages", "asc");
const list = CapillaryList(host(), { label: "Files", items: table.rows.map(row => ({ id: row.title, label: row.title })),
  onChange: id => input.set(id) });
// @ts-expect-error Only declared row keys may be sorted.
table.sort("missing");
// @ts-expect-error A switch uses boolean state.
toggle.set("no");
for (const control of [input, textarea, select, label, badge, button, checkbox, toggle, layout, slider, table, list]) {
  control.destroy();
}
