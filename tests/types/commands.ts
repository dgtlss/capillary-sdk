/// <reference path="../../renderer/capillary.d.ts" />
export {};

declare global {
  interface CapillaryCommands {
    read(): number;
    change(step: 1 | -1): number;
    reset(): number;
    "note.update"(edit: { text: string }): { size: number };
    broken(a: number, b: number): null;
  }
  interface CapillaryEvents {
    changed: number;
    "note.changed": string;
  }
}

const count: Promise<number> = capillary.invoke("read");
const next: Promise<number> = window.capillary.invoke("change", 1);
capillary.invoke("note.update", { text: "hello" }).then(result => result.size.toFixed());
const off: () => void = capillary.on("changed", value => value.toFixed());
capillary.once("note.changed", value => value.trim());
capillary.window.setTitle("Available if granted");
// @ts-expect-error A read takes no payload.
capillary.invoke("read", 1);
// @ts-expect-error A change requires a payload.
capillary.invoke("change");
// @ts-expect-error An unsupported step is rejected.
capillary.invoke("change", 2);
// @ts-expect-error A command cannot take two payloads.
capillary.invoke("broken", 1, 2);
// @ts-expect-error The read command returns a number.
const wrong: Promise<string> = capillary.invoke("read");
// @ts-expect-error Command typo.
capillary.invoke("raed");
// @ts-expect-error Event typo.
capillary.once("change", () => {});
// @ts-expect-error Wrong event type.
capillary.on("changed", (value: string) => {});
// @ts-expect-error Wrong object payload.
capillary.invoke("note.update", { text: false });
declare global { interface CapillaryStates { items: string[] } }
capillary.state("items").subscribe(items => items.map(item => item.trim()));
// @ts-expect-error Unknown state.
capillary.state("typo");
capillary.batch([["change", 1], ["read"]]).then(results => {
  if (results[1].ok) results[1].value.toFixed();
});
// @ts-expect-error Invalid argument inside a batch.
capillary.batch([["change", 2]]);

const items = capillary.state("items").live();
const snapshot: readonly string[] | undefined = items.current;
const ready: Promise<void> = items.ready;
items.subscribe(values => {
  // @ts-expect-error Subscribers receive the same frozen snapshot.
  values.push("item");
});
items.dispose();
const reader = capillary.reader(["read", "note.update"]);
const total: Promise<number> = reader("read");
reader("note.update", { text: "hello" }).then(result => result.size.toFixed());
// @ts-expect-error Granted command outside this reader.
reader("reset");
// @ts-expect-error Missing payload.
reader("note.update");
// @ts-expect-error Unknown command.
capillary.reader(["missing"]);

const list = capillary.signal("items", {
  "note.update": (items, edit) => [...items, edit.text],
  reset: null,
});
const local: readonly string[] | undefined = list.value;
const result: Promise<{size: number}> = list["note.update"]({text: "new"});
list.reset().then(count => count.toFixed());
list.subscribe(items => items[0]?.trim());
// @ts-expect-error Unknown state grant.
capillary.signal("missing");
// @ts-expect-error No command grant.
capillary.signal("items", { erase: null });
// @ts-expect-error Wrong payload.
list["note.update"]({ text: 1 });
// @ts-expect-error Commands must be bound.
capillary.signal("items").reset();
// @ts-expect-error Published snapshots are deeply immutable.
list.value?.push("new");
list.dispose();
