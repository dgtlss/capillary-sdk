const title = document.querySelector("#title");
const text = document.querySelector("textarea");
const search = document.querySelector("#search");
const list = document.querySelector("nav");
const statusLine = document.querySelector("output");
const error = document.querySelector("[role=alert]");
const create = document.querySelector("#new");
const save = document.querySelector("#save");
const remove = document.querySelector("#delete");
const dialog = document.querySelector("dialog");
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const query = (sql, params = []) => capillary.sqlite.query(sql, params);

let notes = [];
let current = null;
let dirty = false;
let busy = false;

function controls() {
  save.disabled = busy || !dirty;
  remove.disabled = busy || !current;
  create.disabled = busy;
  title.readOnly = text.readOnly = busy;
  statusLine.value = busy ? "Working…" : dirty ? "Unsaved changes" : current ? "Saved" : "New note";
  const count = text.value.match(/\S+/g)?.length ?? 0;
  document.querySelector("#words").textContent = count === 1 ? "1 word" : count + " words";
}

function renderList() {
  list.replaceChildren();
  const filter = search.value.trim().toLocaleLowerCase();
  for (const note of notes) {
    if (!note.title.toLocaleLowerCase().includes(filter)) continue;
    const button = document.createElement("button");
    const label = document.createElement("strong");
    label.textContent = note.title;
    const time = document.createElement("small");
    time.textContent = date.format(note.modified);
    button.append(label, time);
    button.setAttribute("aria-current", String(note.id === current));
    button.onclick = () => run(() => openNote(note.id));
    list.append(button);
  }
  if (!list.childElementCount) {
    const message = document.createElement("p");
    message.textContent = filter ? "No matching titles" : "No saved notes yet";
    list.append(message);
  }
}

async function run(action) {
  if (busy || dialog.open || title.disabled) return;
  busy = true;
  controls();
  error.textContent = "";
  try {
    await action();
  } catch (cause) {
    error.textContent = cause.message;
  } finally {
    busy = false;
    controls();
  }
}

async function persist() {
  if (!dirty) return;
  const id = current ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
  const modified = Date.now();
  const label = title.value.trim() || Array.from(text.value.trim().split("\n", 1)[0]).slice(0, 60).join("") || "Untitled";
  await query("INSERT OR REPLACE INTO notes (id, title, body, modified) VALUES (?, ?, ?, ?)",
    [id, label, text.value, modified]);
  current = id;
  title.value = label;
  dirty = false;
  notes = [{ id, title: label, modified }, ...notes.filter(note => note.id !== id)];
  search.value = "";
  renderList();
  list.scrollTop = 0;
}

async function openNote(id) {
  // Switching notes saves the current draft first. A failed write leaves it in the editor.
  await persist();
  const [note] = id ? await query("SELECT title, body FROM notes WHERE id = ?", [id]) : [];
  if (id && !note) throw new Error("This note no longer exists.");
  current = id;
  title.value = note?.title ?? "";
  text.value = note?.body ?? "";
  renderList();
  (id ? text : title).focus();
}

async function start() {
  try {
    await query("CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, title TEXT, body TEXT, modified INTEGER)");
    // Fetch only titles in small batches. Load the body of a note when it opens.
    let batch;
    do {
      batch = await query("SELECT id, title, modified FROM notes ORDER BY modified DESC, id LIMIT 100 OFFSET ?",
        [notes.length]);
      notes.push(...batch);
    } while (batch.length === 100);
    title.disabled = text.disabled = search.disabled = false;
    await run(() => openNote(notes[0]?.id ?? null));
  } catch (cause) {
    statusLine.value = "Unavailable";
    error.textContent = cause.message;
  }
}

title.oninput = text.oninput = () => { dirty = true; controls(); };
search.oninput = renderList;
save.onclick = () => run(persist);
create.onclick = () => run(() => openNote(null));
remove.onclick = () => dialog.showModal();
dialog.querySelector("[value=delete]").onclick = () => {
  dialog.close();
  run(async () => {
    await query("DELETE FROM notes WHERE id = ?", [current]);
    notes = notes.filter(note => note.id !== current);
    dirty = false;
    await openNote(null);
  });
};
capillary.on("menu", action => {
  if (action === "new") create.click();
  if (action === "save") save.click();
});
start();
