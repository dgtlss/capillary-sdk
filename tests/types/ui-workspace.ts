/// <reference path="../../ui/tabs.d.ts" />
/// <reference path="../../ui/toolbar.d.ts" />
/// <reference path="../../ui/context-menu.d.ts" />
/// <reference path="../../ui/combobox.d.ts" />
/// <reference path="../../ui/property-inspector.d.ts" />
/// <reference path="../../ui/color-picker.d.ts" />
/// <reference path="../../ui/notifications.d.ts" />
/// <reference path="../../ui/task-list.d.ts" />
export {};

const host = () => document.createElement("div");
const draft = document.createElement("textarea");
const tabs = CapillaryTabs(host(), { label: "Files", items: [{ id: "readme", label: "README", content: draft }] });
tabs.add({ id: "log", label: "Output", content: "Ready", closable: true });
if (tabs.value) tabs.select(tabs.value);
const toolbar = CapillaryToolbar(host(), { label: "View", items: [
  { id: "wrap", label: "Wrap", pressed: false, run: on => { draft.wrap = on ? "soft" : "off"; } },
] });
const menu = CapillaryContextMenu(host(), { label: "Actions", target: draft, items: [
  { label: "Wrap", run: () => toolbar.setPressed("wrap", true) },
] });
const combo = CapillaryCombobox(host(), { label: "File", items: [{ id: "log", label: "Output" }],
  onChange: id => tabs.select(id) });
combo.set([{ id: "readme", label: "README" }]);
const inspector = CapillaryPropertyInspector(host(), { label: "Style", groups: [
  { label: "Type", fields: [{ name: "size", label: "Size", type: "number", value: 12 }] },
] });
const color = CapillaryColorPicker(host(), { label: "Tint", value: "#ffaa00",
  onChange: hex => { draft.style.color = hex; } });
const notices = CapillaryNotifications(host(), { label: "Updates" });
const tasks = CapillaryTaskList(host(), { label: "Exports",
  onRetry: id => notices.show({ message: "Retrying " + id }) });
tasks.upsert({ id: "map", label: "Map", state: "running", progress: 0.4 });
// @ts-expect-error Task state names are a closed set.
tasks.upsert({ id: "map", label: "Map", state: "invalid" });
for (const control of [tabs, toolbar, menu, combo, inspector, color, notices, tasks]) control.destroy();
