/// <reference path="../../renderer/capillary.d.ts" />
export {};

const count: Promise<number> = capillary.invoke<number>("read");
const unknownResult: Promise<unknown> = capillary.invoke("custom", { text: "hello" });
const off: () => void = window.capillary.on<number>("changed", value => value.toFixed());
capillary.once<{ x: number }>("point", value => value.x);
const settings: Promise<{ enabled: boolean } | null> = capillary.store.get("settings");
const dialog: Promise<boolean> = capillary.dialog.saveText("note.txt", "Hello");
const confirmed: Promise<boolean> = capillary.dialog.confirm("Clear?", "Cannot be undone.", "Clear");
const notified: Promise<null> = capillary.dialog.message("Finished");
const code: string = new capillary.CapillaryError("domain", "Try again").code;
const title = capillary.invoke("title");
// @ts-expect-error The default inferred result is unknown.
const unchecked: Promise<string> = title;
// @ts-expect-error The renderer cannot change the identity of a window.
capillary.window.id = "admin";

const read = capillary.reader(["read"]);
const result: Promise<number> = read<number>("read");
// @ts-expect-error Reader names are restricted even without declarations.
read("other");
const live = capillary.state<{row: {id: number}}>("row").live();
// @ts-expect-error Nested records are frozen too.
if (live.current) live.current.row.id = 1;
