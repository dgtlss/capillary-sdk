const field = selector => document.querySelector(selector);
const titleField = field("#title");
const bodyField = field("textarea");
const typed = (input, value) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
async function until(condition, message) {
  for (let i = 0; i < 150; i++) {
    if (condition()) return;
    const problem = field("[role=alert]").textContent;
    if (problem) throw new Error(problem);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(message);
}
await until(() => !field("#new").disabled, "Notebook did not open");
const label = "O'Brien <em>draft</em>";
typed(titleField, label);
typed(bodyField, "Don't forget the café.");
await capillaryTest.menu("save");
await until(() => field("nav strong")?.textContent === label, "Menu save failed");
if (field("nav em")) throw new Error("Note rendered as HTML");
await capillaryTest.menu("new");
await until(() => !titleField.value, "Could not start a new note");
typed(titleField, "Packing list");
typed(bodyField, "Passport\nTickets");
field("nav button").click();
await until(() => bodyField.value === "Don't forget the café.", "Could not reopen saved note");
typed(bodyField, "Updated");
// Simulate an unavailable table and make sure navigation keeps the draft on failure.
await capillary.sqlite.query("ALTER TABLE notes RENAME TO offline");
field("#new").click();
await until(() => field("[role=alert]").textContent && !field("#save").disabled, "Write failure was hidden");
if (bodyField.value !== "Updated") throw new Error("Lost the draft after a failed write");
await capillary.sqlite.query("ALTER TABLE offline RENAME TO notes");
field("#save").click();
await until(() => field("output").value === "Saved", "Update failed");
const rows = await capillary.sqlite.query("SELECT body FROM notes WHERE title = ?", [label]);
if (rows.length !== 1 || rows[0].body !== "Updated") throw new Error("Expected one updated row");
typed(field("#search"), "PACKING");
if (field("nav strong")?.textContent !== "Packing list" || document.querySelectorAll("nav button").length !== 1)
  throw new Error("Search or save on switch failed");
typed(field("#search"), "");
field("#delete").click();
field("[value=cancel]").click();
await until(() => !field("dialog").open, "Cancel failed");
if (bodyField.value !== "Updated") throw new Error("Cancel removed the note");
field("#delete").click();
field("[value=delete]").click();
await until(() => !bodyField.value && !field("#new").disabled, "Delete failed");
const remaining = await capillary.sqlite.query("SELECT title FROM notes");
if (remaining.length !== 1 || remaining[0].title !== "Packing list") throw new Error("Unexpected rows after delete");
field("nav button").click();
await until(() => bodyField.value === "Passport\nTickets", "Second note did not persist");
return { sqlite: true, menu: true, search: true };
