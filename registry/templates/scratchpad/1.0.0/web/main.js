const field = document.querySelector("textarea");
const save = document.querySelector("button");
const statusLine = document.querySelector("output");
const alertLine = document.querySelector("[role=alert]");

async function openDraft() {
  try {
    field.value = await capillary.store.get("draft") ?? "";
    field.disabled = false;
    statusLine.value = field.value ? "Saved" : "New draft";
    field.focus();
  } catch (error) {
    statusLine.value = "Unavailable";
    alertLine.textContent = error.message;
  }
}

let saving = false;
field.oninput = () => {
  save.disabled = saving;
  statusLine.value = "Unsaved";
};
save.onclick = async () => {
  const draft = field.value;
  saving = save.disabled = true;
  alertLine.textContent = "";
  statusLine.value = "Saving…";
  try {
    await capillary.store.set("draft", draft);
    statusLine.value = field.value === draft ? "Saved" : "Unsaved";
  } catch (error) {
    statusLine.value = "Unsaved";
    alertLine.textContent = error.message;
  } finally {
    saving = false;
    save.disabled = statusLine.value === "Saved";
  }
};
capillary.on("save", () => save.click());
openDraft();
