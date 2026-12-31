const field = document.querySelector("textarea");
async function until(ready) {
  for (let i = 0; i < 100; i++) {
    if (ready()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(document.querySelector("[role=alert]").textContent || "Draft timed out");
}
await until(() => !field.disabled);
field.value = "A café\nOn Main Street";
field.dispatchEvent(new Event("input"));
await capillaryTest.menu("save");
await until(() => document.querySelector("output").value === "Saved");
if (await capillary.store.get("draft") !== field.value) throw new Error("Draft changed on save");
return { saved: true };
