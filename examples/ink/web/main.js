"use strict";
const $ = selector => document.querySelector(selector);
const { invoke, clipboard, dialog } = capillary;
const library = createInkLibrary(capillary);
let model, timer, savedIndex = -1;
const fields = [];

// Reuse one vector tree at different sizes along the contours of the print.
function grove(id, points, gap, low, high) {
  const group = $("#" + id);
  let seed = 521;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let n = 1; n < points.length; n++) {
    const [start, a] = points[n - 1], [end, b] = points[n];
    for (let x = start; x < end; x += gap * (0.5 + random())) {
      const y = a + (b - a) * (x - start) / (end - start);
      const scale = low + (high - low) * random();
      const tree = document.createElementNS("http://www.w3.org/2000/svg", "use");
      tree.setAttribute("href", "#pine");
      tree.setAttribute("transform", `translate(${x} ${y + 4}) scale(${scale * (.45 + random() * .43)} ${scale})`);
      group.append(tree);
    }
  }
}
grove("far-trees", [[0,140],[180,207],[230,225],[280,228],[317,247],[364,256]], 4, .08, .34);
grove("east-trees", [[938,278],[999,234],[1080,202]], 6, .16, .86);
grove("west-trees", [[0,252],[60,241],[120,267],[194,296],[245,329],[301,363],[337,373]], 9, .45, 1.7);
grove("west-trees", [[40,265],[89,245],[116,280]], 26, 2.3, 3.2);
grove("near-trees", [[849,450],[912,432],[973,409],[1030,390],[1080,365]], 10, .34, 1.4);

function notify(message) {
  const box = $("#notice");
  box.textContent = message;
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { box.hidden = true; }, 3200);
}
const attempt = fn => async (...args) => {
  try { await fn(...args); } catch (error) { notify(error.message); }
};

function mini(node, colours) {
  node.replaceChildren(...colours.map(colour => {
    const strip = document.createElement("i");
    strip.style.backgroundColor = colour;
    return strip;
  }));
}

function render(next) {
  model = next;
  const { current, saved } = model;
  $("#palette-name").textContent = current.name;
  $("#back").disabled = !model.undo;
  $("#forward").disabled = !model.redo;
  savedIndex = saved.findIndex(p => p.name === current.name && p.colours.join() === current.colours.join());
  const savedNow = savedIndex >= 0;
  $("#save").classList.toggle("saved", savedNow && library.ready);
  $("#save span").textContent = savedNow ? "Saved" : "Save";
  $("#save").title = savedNow ? "Remove saved palette" : "Save palette";
  if (!library.ready) {
    $("#save span").textContent = "Retry";
    $("#save").title = "Retry loading the library";
  }
  $("#save").setAttribute("aria-label", $("#save").title);
  current.colours.forEach((colour, index) => {
    document.documentElement.style.setProperty("--ink-" + (index + 1), colour);
    const { picker, hex, copy } = fields[index];
    picker.value = colour;
    if (hex !== document.activeElement) hex.value = colour;
    copy.title = "Copy " + colour;
    copy.setAttribute("aria-label", copy.title);
  });
  document.body.dataset.ready = "true";
}

async function update(name, payload) {
  const next = await invoke(name, payload);
  render(next);
  return next;
}

for (let index = 0; index < 5; index++) {
  const section = document.createElement("section");
  section.className = "swatch";
  const label = "Colour " + (index + 1);
  section.innerHTML = `<div class="ink"><input type="color" aria-label="${label} picker"></div>
    <div class="value"><input type="text" autocomplete="off" spellcheck="false" maxlength="7" aria-label="${label} hex">
    <button class="icon"><svg><use href="#copy"/></svg></button></div>`;
  const [picker, hex, copy] = section.querySelectorAll("input,button");
  fields.push({ picker, hex, copy });
  section.firstChild.style.backgroundColor = `var(--ink-${index + 1})`;
  picker.onchange = attempt(() => update("palette.edit", { index, colour: picker.value }));
  hex.onfocus = () => hex.select();
  hex.onkeydown = event => {
    if (event.key === "Escape") hex.value = model.current.colours[index];
    if (event.key === "Enter" || event.key === "Escape") hex.blur();
  };
  hex.onchange = attempt(async () => {
    const text = hex.value.trim();
    try {
      const colour = text.startsWith("#") ? text : "#" + text;
      await update("palette.edit", { index, colour });
    } finally { hex.value = model.current.colours[index]; }
  });
  copy.onclick = attempt(async () => {
    const value = model.current.colours[index];
    await clipboard.writeText(value);
    notify("Copied " + value);
  });
  $("#swatches").append(section);
}

function hideLibrary() {
  $("#palettes").hidden = true;
  $("#library").setAttribute("aria-expanded", "false");
}

function showLibrary() {
  if (!model) return;
  const menu = $("#palettes");
  menu.replaceChildren();
  let index = 0;
  for (const [title, entries] of [["Collection", model.presets], ["Saved", model.saved]]) {
    if (!entries.length) continue;
    const heading = document.createElement("h3");
    heading.textContent = title;
    menu.append(heading);
    for (const entry of entries) {
      const position = index++;
      const button = document.createElement("button");
      const swatch = document.createElement("span");
      swatch.className = "mini";
      mini(swatch, entry.colours);
      const name = document.createElement("span");
      name.className = "option-name";
      name.textContent = entry.name;
      button.append(swatch, name);
      button.classList.toggle("active", entry.name === model.current.name && entry.colours.join() === model.current.colours.join());
      button.onclick = attempt(async () => {
        hideLibrary();
        $("#library").focus();
        await update("palette.select", position);
      });
      menu.append(button);
    }
  }
  const open = document.createElement("button");
  open.textContent = "Import CSS…";
  open.onclick = importFile;
  menu.append(document.createElement("hr"), open);
  menu.hidden = false;
  $("#library").setAttribute("aria-expanded", "true");
  (menu.querySelector(".active") || menu.querySelector("button")).focus();
}

$("#library").onclick = () => $("#palettes").hidden ? showLibrary() : hideLibrary();
document.addEventListener("pointerdown", e => { if (!e.target.closest(".picker")) hideLibrary(); });
document.addEventListener("focusin", e => { if (!e.target.closest(".picker")) hideLibrary(); });
$("#palettes").onkeydown = event => {
  if (event.key === "Escape") { hideLibrary(); $("#library").focus(); }
  if (["ArrowDown", "ArrowUp"].includes(event.key)) {
    event.preventDefault();
    const options = [...$("#palettes").querySelectorAll("button")];
    const direction = event.key === "ArrowDown" ? 1 : -1;
    options[(options.indexOf(document.activeElement) + direction + options.length) % options.length].focus();
  }
};

const shuffle = attempt(() => update("palette.shuffle"));
const inspect = attempt(() => invoke("contrast.open"));
const importFile = attempt(async () => {
  hideLibrary();
  const file = await dialog.openText();
  if (file) await update("palette.import", file.text);
});
const exportFile = attempt(async () => {
  const css = await invoke("palette.css");
  if (await dialog.saveText("ink.css", css)) notify("CSS exported");
});

function saveAs() {
  if (!model || document.querySelector("dialog[open]")) return;
  if (!library.ready) { loadLibrary(); return; }
  mini($("#save-preview"), model.current.colours);
  $("#saved-name").value = savedIndex === -1 && model.current.name !== "Untitled" ? model.current.name : "";
  $("#name-error").textContent = "";
  $("#naming").showModal();
  $("#saved-name").select();
}

async function loadLibrary() {
  $("#save").disabled = true;
  try {
    render(await library.load());
    document.body.dataset.loaded = "true";
  } catch (error) {
    notify("Could not load saved palettes. Retry before saving.");
  } finally { $("#save").disabled = false; }
}

async function persist(name, value) {
  $("#save").disabled = true;
  try { render(await library.change(name, value)); }
  finally {
    $("#save").disabled = false;
    if (!library.ready) render(model);
  }
}
$("#name-form").onsubmit = async event => {
  event.preventDefault();
  const submit = event.submitter || $("#name-form .primary");
  submit.disabled = true;
  try {
    await persist("library.save", $("#saved-name").value);
    $("#naming").close();
    notify("Palette saved");
  } catch (error) { $("#name-error").textContent = error.message; }
  finally { submit.disabled = false; }
};
$("#cancel-save").onclick = () => $("#naming").close();
$("#cancel-delete").onclick = () => $("#deleting").close();
$("#confirm-delete").onclick = attempt(async () => {
  $("#deleting").close();
  await persist("library.delete", savedIndex);
  notify("Palette removed");
});

$("#save").onclick = () => {
  if (!library.ready) { loadLibrary(); return; }
  if (savedIndex >= 0) $("#deleting").showModal();
  else saveAs();
};
$("#back").onclick = attempt(() => update("palette.undo"));
$("#forward").onclick = attempt(() => update("palette.redo"));
$("#random").onclick = shuffle;
$("#inspect").onclick = inspect;
$("#export").onclick = exportFile;

capillary.on("menu", action => {
  if (document.querySelector("dialog[open]")) return;
  ({ save: saveAs, export: exportFile, open: importFile, shuffle })[action]?.();
});

attempt(async () => {
  render(await invoke("palette.read"));
  await loadLibrary();
})();
