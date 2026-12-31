"use strict";

// Each project owns its session drafts. Loading declarations always goes through the launcher.
const drafts = new Map();
const regions = ["toolbar","sidebar","settings"];
const grantGroups = {
  Desktop: [
    ["Window","Change title and window state"], ["Message","Show native alerts and confirmations"],
    ["ClipboardRead","Read clipboard text"], ["ClipboardWrite","Copy text to the clipboard"],
    ["OpenText","Read a file chosen in a dialog"], ["SaveText","Write a file chosen in a dialog"],
    ["UserPresence","Request native authentication"],
    ["Storage","Use the shared local key-value store"]
  ],
  Services: [
    ["SQLite","Query the app database","sqlite"], ["FileSystem","Manage scoped files","fs"],
    ["Secure","Access stored credentials","secure"], ["HTTP","Contact allowed HTTPS hosts","http"],
    ["Process","Run bundled helpers","process"], ["Notifications","Send notifications","notifications"],
    ["Updates","Check for updates","updates"]
  ]
};
const unique = values => new Set(values).size === values.length;
const identifier = value => /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(value);
const lengthOf = value => new TextEncoder().encode(value).length;
const validLabel = value => value.trim() && !/[\x00-\x1f\x7f]/.test(value) && lengthOf(value)<=256;
const capital = name => name[0].toUpperCase()+name.slice(1);
const controls = w => regions.flatMap(name=>w[name]);
const draft = () => drafts.get(state.project.path);
const currentWindow = () => draft().windows[draft().index];
const newWindow = (title,id="main") => ({
  title,id,page:"index.html",width:900,height:600,min_width:320,min_height:240,
  titlebar:"standard",resizable:true,visible:true,vibrancy:false,
  toolbar:[], sidebar:[], settings:[], permissions:[], commands:[]
});

function loadDrafts() {
  if (!state.project.config) return;
  if (!state.windows && draft()) return;
  const windows = state.windows || [newWindow(state.project.config.name)];
  drafts.set(state.project.path, {windows,index:0,selected:null,loaded:Boolean(state.windows)});
}

// Blood interpolates $ even in ordinary quoted strings. Encode it and all source delimiters.
const literal = value => '"' + value.replace(/["\\$\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
  c=>"\\u{"+c.codePointAt(0).toString(16)+"}") + '"';
const strings = values => "["+values.map(literal).join(", ")+"]";
const grants = w => "permissions: ["+w.permissions.map(name=>"."+name).join(", ")+"]";
function bloodWindow(w) {
  const lines = [
    "id: "+literal(w.id)+", title: "+literal(w.title)+", page: "+literal(w.page),
    `width: ${Number(w.width)}, height: ${Number(w.height)}, min_width: ${Number(w.min_width)}, min_height: ${Number(w.min_height)}`,
    `resizable: ${w.resizable}, visible: ${w.visible}, titlebar: ${literal(w.titlebar)}, vibrancy: ${w.vibrancy}`,
    "commands: "+strings(w.commands), grants(w)
  ];
  if (w.states?.length) lines.push("states: "+strings(w.states));
  for (const region of regions) {
    if (!w[region].length) continue;
    const linesForControl = w[region].map(c=>{
      const fields = ["id: "+literal(c.id), "label: "+literal(c.label), "kind: "+literal(c.kind)];
      if (c.value) fields.push("value: "+literal(c.value));
      if (c.items.length) fields.push("items: "+strings(c.items));
      if (c.state) fields.push("state: "+literal(c.state));
      if (!c.enabled) fields.push("enabled: false");
      return "        capillary.Control { "+fields.join(", ")+" }";
    });
    lines.push(region+": [\n"+linesForControl.join(",\n")+"\n    ]");
  }
  return "capillary.Window {\n    "+lines.join("\n    ")+"\n}";
}

function validateDraft(w) {
  if (!identifier(w.id) || !unique(draft().windows.map(item=>item.id))) return "Use a unique window ID starting with a letter.";
  if (!validLabel(w.title)) return "Enter a title of up to 256 UTF-8 bytes.";
  if (!w.page.endsWith(".html") || lengthOf(w.page)>1024 ||
      w.page.split("/").some(p=>!p || p.startsWith(".") || lengthOf(p)>255 || /[\\:?#%\x00-\x1f\x7f]/.test(p)))
    return "Enter a relative .html page without hidden or parent folders.";
  for (const [key,min] of [["min_width",100],["min_height",80],["width",+w.min_width],["height",+w.min_height]]) {
    if (!/^\d+$/.test(w[key]) || +w[key]<min || +w[key]>16384)
      return capital(key.replace("_"," "))+" must be between "+min+" and 16384.";
  }
  if (!draft().windows.some(win=>win.visible)) return "Show at least one window at launch.";
  if (!unique(w.commands) || w.commands.some(id=>!identifier(id) || id.startsWith("cap.")))
    return "Commands need unique IDs outside the cap. namespace.";
  if (!unique(controls(w).map(c=>c.id))) return "Give each control a unique ID.";
  for (const c of controls(w)) {
    if (!identifier(c.id) || !validLabel(c.label)) return "Each control needs an ID and label.";
    if (lengthOf(c.value)>4096 || /[\0\r\n]/.test(c.value)) return "Use a single-line value up to 4096 UTF-8 bytes.";
    if (c.kind==="select" && (!c.items.includes(c.value) || c.items.length>128 ||
        !unique(c.items) || c.items.some(item=>!validLabel(item)))) return "Enter 1–128 distinct choices and select a value.";
  }
  return "";
}

const options = (values,value) => values.map(item=>
  `<option value="${esc(item)}" ${item===value?"selected":""}>${esc(item)}</option>`).join("");
function field(key,label,value,choices) {
  const id = 'id="edit-'+key+'" data-field="'+key+'"';
  if (typeof value==="boolean")
    return `<label class="tick"><input type="checkbox" ${id} ${value?"checked":""}>${label}</label>`;
  const input = choices ? `<select ${id}>${options(choices,value)}</select>` :
    `<input ${id} type="${/width|height/.test(key)?"number":"text"}" value="${esc(value)}" spellcheck="false">`;
  return `<label>${label}${input}</label>`;
}

function editorHeading() {
  const d = draft();
  return `<div class="editor-top"><h1>${page==="Designer" && d.building?"App builder":tab(page)}</h1>
    ${page==="Designer"?builderHeading():""}${button("inspect","Load from project…","refresh")}</div>
    <div class="draft-bar"><label>Window <select id="window-id">${d.windows.map((w,i)=>
      `<option value="${i}" ${i===d.index?"selected":""}>${esc(w.id || "Untitled")}</option>`).join("")}</select></label>
    <span>${d.loaded?"Project draft":"New draft"} · Session only</span>
    ${d.windows.length>1?'<button id="remove-window">Remove draft</button>':""}
    <button id="add-window" ${d.windows.length===32?"disabled":""}>+ Window</button></div>`;
}

function exportArea() {
  return `<div class="export"><div class="section"><h2>Blood</h2><div class="actions">
    ${page==="Permissions"?'<button id="copy-grants">Copy permissions</button>':jump("Permissions","Edit permissions")}
    <button id="copy-window" class="primary">Copy window</button></div></div>
    <div id="draft-note" role="status"></div>
    <pre class="panel" tabindex="0" id="blood"></pre></div>`;
}

function refreshDraft() {
  if ($("#create")) return refreshBuilder();
  const w = currentWindow(), error = validateDraft(w);
  $("#window-id").selectedOptions[0].textContent = w.id || "Untitled";
  $("#blood").textContent = error ? "" : bloodWindow(w);
  $("#blood").hidden = !!error;
  $("#draft-note").textContent = error || "Copy into src/main.blood for review. Studio leaves source files unchanged.";
  $("#draft-note").classList.toggle("warn",!!error);
  $("#copy-window").disabled = !!error;
  if ($("#copy-grants")) $("#copy-grants").disabled = !!error;
  if (page==="Designer") {
    $("#canvas").innerHTML = preview(w);
    const ratio = Math.min(2.6,Math.max(.55,(Number(w.width)||1)/(Number(w.height)||1)));
    $("#proof").style.aspectRatio = String(ratio);
    $("#proof").style.maxWidth = (ratio*260)+"px";
  }
}

function preview(w) {
  const row = region=>w[region].map((c,i)=>{
    const text = c.kind==="select" ? c.value+" ▾" : c.kind==="toggle" ? (c.value==="true"?"☑ ":"☐ ")+c.label :
      (c.kind==="search"?"⌕ ":"")+(c.value||c.label);
    return `<button class="sample ${c.enabled?"":"muted"}" data-region="${region}" data-index="${i}"
      aria-pressed="${draft().selected===c}" title="Edit ${esc(c.label)}">${esc(text)}</button>`;
  }).join("");
  return `<div class="proof-stage"><div id="proof" class="${w.titlebar} ${w.vibrancy?"vibrant":""}">
    ${w.titlebar==="hidden"?"":`<div class="proof-title">${esc(w.title)}</div>`}
    ${w.toolbar.length?`<div class="proof-tools">${row("toolbar")}</div>`:""}
    <div class="proof-body">${w.sidebar.length?`<div class="proof-side">${row("sidebar")}</div>`:""}
    <div class="proof-page">${icon("Designer")}${esc(w.page)}</div></div></div></div>
    <div class="measure">${esc(w.width)} × ${esc(w.height)} · ${w.resizable?"Resizable":"Fixed"}${w.visible?"":" · Hidden at launch"}</div>
    ${w.settings.length?`<div class="proof-settings">Settings ${row("settings")}</div>`:""}`;
}

function controlEditor(w) {
  const c = draft().selected;
  if (!c) return "";
  const region = regions.find(name=>w[name].includes(c));
  const index = w[region].indexOf(c);
  return `<div id="control-editor"><div class="section"><h2>${capital(region)} control</h2>
    <div class="actions"><button data-move="-1" ${index?"":"disabled"}>Earlier</button>
    <button data-move="1" ${index<w[region].length-1?"":"disabled"}>Later</button><button id="remove-control">Remove</button></div></div>
    <div class="fields">${field("kind","Kind",c.kind,["button","toggle","search","text","select"])}
    ${field("controlId","Control ID",c.id)}${field("label","Label",c.label)}${field("enabled","Enabled",c.enabled)}
    ${c.kind==="select"?'<label>Choices, one per line<textarea id="edit-items" data-field="items">'+esc(c.items.join("\n"))+'</textarea></label>':""}
    ${c.kind==="button"?field("action","App builder action",c.action||"Report",["Report","Increment","Clear completed","Reset page"]):
      field("value","Value",c.value,c.kind==="select"?c.items:c.kind==="toggle"?["true","false"]:null)}</div></div>`;
}

function designer() {
  const w = currentWindow();
  if (draft().building) return editorHeading()+builderView(w);
  return editorHeading()+`<div class="panel designer"><div class="workbench">
    <div id="canvas"></div><div class="add-tools">${regions.map(name=>
      `<button data-add="${name}" ${w[name].length>=64?"disabled":""}>+ ${capital(name)}</button>`).join("")}</div>
    </div><div class="inspector fields">
    ${field("id","Window ID",w.id)}${field("titlebar","Title bar",w.titlebar,["standard","unified","hidden"])}
    ${field("title","Title",w.title)}${field("page","Page",w.page)}
    ${field("width","Width",w.width)}${field("height","Height",w.height)}
    ${field("min_width","Min width",w.min_width)}${field("min_height","Min height",w.min_height)}
    ${field("resizable","Resizable",w.resizable)}${field("vibrancy","Vibrancy",w.vibrancy)}
    ${field("visible","Show at launch",w.visible)}</div></div>
    ${controlEditor(w)}`+exportArea();
}

function permissions(c) {
  const w = currentWindow(), configured = {...services(c),updates:c.updates};
  return editorHeading()+head("Application commands",jump("Designer","Edit window"))+
    `<label class="commands">Allowed command IDs, separated by commas
    <input id="edit-commands" data-field="commands" value="${esc(w.commands.join(", "))}" spellcheck="false"></label>`+
    Object.entries(grantGroups).map(([label,items])=>head(label,label==="Services"?jump("Plugins","Manage plugins"):"")+
      `<div class="panel grants">${items.map(([grant,description,plugin])=>
        `<label><input type="checkbox" data-grant="${grant}" ${w.permissions.includes(grant)?"checked":""}>
        <span><code>.${grant}</code>${description}
        ${plugin&&!enabled(configured[plugin])?`<em>Requires ${plugin} in manifest</em>`:""}</span></label>`).join("")}</div>`).join("")+exportArea();
}

function updateField(input) {
  const key = input.dataset.field, w = currentWindow(), c = draft().selected;
  const value = input.type==="checkbox" ? input.checked : input.value;
  if (key==="commands") w.commands = value.trim() ? value.split(",").map(item=>item.trim()) : [];
  else if (key==="kind") {
    c.kind = value;
    if (c.kind==="button") delete c.state;
    c.action = "Report";
    c.items = value==="select"?["First","Second"]:[];
    c.value = value==="toggle"?"false":c.items[0]||"";
    redrawDraft("#edit-kind");
    return;
  } else if (key==="items") {
    c.items = value.split("\n");
    if (!c.items.includes(c.value)) c.value = c.items[0];
    $("#edit-value").innerHTML = options(c.items,c.value);
  } else if (["label","controlId","enabled","value","action"].includes(key)) c[key==="controlId"?"id":key] = value;
  else w[key] = value;
  refreshDraft();
}

function redrawDraft(focus) {
  $("article").innerHTML = content();
  refreshDraft();
  const element = $(focus);
  element?.focus({preventScroll:true});
  element?.scrollIntoView({block:"nearest"});
}

function nextId(items,prefix) {
  let n = 1;
  while (items.some(item=>item.id===prefix+n)) n++;
  return prefix+n;
}

document.addEventListener("input",event=>{
  const input = event.target;
  if (input.dataset.field) updateField(input);
  if (input.dataset.grant) {
    const w = currentWindow(), grant = input.dataset.grant;
    w.permissions = input.checked ? [...w.permissions,grant] : w.permissions.filter(name=>name!==grant);
    refreshDraft();
  }
});
document.addEventListener("change",event=>{
  if (event.target.id!=="window-id") return;
  draft().index = +event.target.value;
  draft().selected = null;
  redrawDraft("#window-id");
});
document.addEventListener("click",async event=>{
  const b = event.target.closest("button");
  if (!b || (!$("#blood") && !$("#create"))) return;
  const d = draft(), w = currentWindow(), {add,region,index,move} = b.dataset;
  if (b.id==="add-window") {
    const id = nextId(d.windows,"window");
    d.index = d.windows.push(newWindow("New window",id))-1;
    d.selected = null;
    redrawDraft(page==="Designer"?d.building?"#block-label":"#edit-title":"#edit-commands");
  } else if (b.id==="remove-window") {
    d.windows.splice(d.index,1);
    d.index = Math.min(d.index,d.windows.length-1);
    d.selected = null;
    redrawDraft("#window-id");
  } else if (add) {
    d.selected = {id:nextId(controls(w),"control"),label:"New button",kind:"button",value:"",items:[],enabled:true};
    w[add].push(d.selected);
    redrawDraft("#edit-kind");
  } else if (region) {
    d.selected = w[region][index];
    redrawDraft("#edit-label");
  } else if (move || b.id==="remove-control") {
    const name = regions.find(key=>w[key].includes(d.selected)), group = w[name];
    const pos = group.indexOf(d.selected);
    group.splice(pos,1);
    if (move) group.splice(pos+Number(move),0,d.selected);
    else d.selected = null;
    redrawDraft(move?"#edit-kind":`[data-add="${name}"]`);
  } else if (b.id==="copy-window" || b.id==="copy-grants") {
    const note = $("#draft-note");
    try {
      await capillary.clipboard.writeText(b.id==="copy-window"?bloodWindow(w):grants(w));
      note.textContent = "Copied to the clipboard.";
    } catch (error) { note.textContent = error.message; }
  }
});
