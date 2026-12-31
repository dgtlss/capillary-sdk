"use strict";

const blockDefaults = {
  Heading:["My list",""], Paragraph:["Add a few items to get started.",""],
  Checklist:["Tasks","First task\nSecond task"], Counter:["Count","0"],
  Notes:["Notes",""], Reset:["Reset page",""]
};

function newBlock(kind) {
  const [label,value] = blockDefaults[kind];
  return {kind,label,value};
}

function newApp() {
  return {name:"My List", id:"local.capillary.mylist", accent:"Blue", index:0,
    blocks:["Heading","Checklist"].map(newBlock)};
}

function packingExample(id) {
  const w = newWindow("Field Kit",id);
  w.toolbar.push({id:"find",kind:"search",label:"Find gear",value:"",items:[],enabled:true},
    {id:"pack",kind:"button",label:"Add bag",action:"Increment",value:"",items:[],enabled:true});
  w.settings.push({id:"hide",kind:"toggle",label:"Hide packed gear",value:"false",items:[],enabled:true});
  w.app = {name:"Field Kit",id:"local.capillary.fieldkit",accent:"Teal",index:1,blocks:[
    {kind:"Heading",label:"Weekend hike",value:""},
    {kind:"Checklist",label:"Pack before leaving",value:"Water bottle\nTrail map\nHeadlamp"},
    {kind:"Counter",label:"Bags packed",value:"0"},
    {kind:"Notes",label:"Trail notes",value:"Meet at the west gate."},
    newBlock("Reset")
  ]};
  return w;
}

function appData(w) {
  const {name,id,blocks,accent} = w.app;
  const win = {id:w.id,title:w.title,resizable:w.resizable,vibrancy:w.vibrancy,titlebar:w.titlebar};
  for (const key of ["width","height","min_width","min_height"]) win[key] = Number(w[key]);
  for (const region of regions) win[region] = w[region].map(({id,label,kind,value,items,enabled,action})=>
    ({id,label,kind,value,items,enabled,action:action||"Report"}));
  return {name,id,blocks,accent,window:win};
}

function builderHeading() {
  return `<div class="actions">
    <button id="example" ${draft().windows.length>=32?"disabled":""}>+ Field Kit example</button>
    <button id="mode" class="primary">${draft().building?"Edit window":"App builder"}</button></div>`;
}

function builderView(w) {
  const app = w.app ||= newApp(), b = app.blocks[app.index];
  const multiline = b.kind==="Checklist" || b.kind==="Notes";
  const value = multiline ? `<label>${b.kind==="Checklist"?"Items, one per line":"Initial text"}
    <textarea id="block-value">${esc(b.value)}</textarea></label>` :
    b.kind==="Counter" ? `<label>Starting count<input id="block-value" value="${esc(b.value)}"></label>` : "";
  return `<div class="panel builder designer">
    <div class="workbench">
      <div class="trial"><strong>Live preview</strong><button id="reset-preview">Restart</button></div>
      <div class="simulation">
        ${w.titlebar==="hidden"?"":`<div class="proof-title">${esc(w.title)}</div>`}
        <div id="live-toolbar"></div>
        <div class="preview-body"><div id="live-sidebar"></div><div class="app-page"></div></div>
        <div id="live-settings"></div>
      </div>
    </div>
    <div class="inspector fields">
      <label>Page content<select id="block-index">${app.blocks.map((block,i)=>
        `<option value="${i}" ${app.index===i?"selected":""}>${i+1}. ${block.kind} · ${esc(block.label)}</option>`).join("")}</select></label>
      <label>${["Heading","Paragraph"].includes(b.kind)?"Text":"Label"}<input id="block-label" value="${esc(b.label)}"></label>
      ${value}
      <div class="actions"><button data-shift="-1" ${app.index?"":"disabled"}>Earlier</button>
      <button data-shift="1" ${app.index===app.blocks.length-1?"disabled":""}>Later</button>
      <button id="delete-block" ${app.blocks.length===1?"disabled":""}>Remove</button></div>
      <div class="actions"><select id="new-block" aria-label="Block type">${options(Object.keys(blockDefaults),"Notes")}</select>
      <button id="add-block" ${app.blocks.length>=32?"disabled":""}>+ Add</button></div>
      <label>Accent<select id="accent">${options(["Blue","Teal","Plum","Rust"],app.accent)}</select></label>
      <button id="edit-native">Edit native controls</button>
    </div>
  </div>
  ${head("New project",'<button id="create" class="primary">Choose location…</button>')}
  <div class="fields app-config">
    <label>App and folder name<input id="app-name" value="${esc(app.name)}"></label>
    <label>Application ID<input id="app-id" value="${esc(app.id)}" spellcheck="false"></label>
  </div>
  <p id="app-error" role="status" class="warn"></p>
  <p>Creates one visible window with these controls and a new index.html. Preview changes are temporary.
  Project code, commands, state bindings and permissions stay behind. Choose a parent folder for the new project.</p>`;
}

function validateApp(w,data) {
  const invalid = validateDraft(w);
  if (invalid) return "Edit window · "+invalid;
  if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,62}$/.test(data.name) || data.name.endsWith(" "))
    return "Use a name of 1–63 letters, digits, spaces, hyphens or underscores, starting with a letter or digit.";
  if (!/^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z][A-Za-z0-9-]*)+$/.test(data.id) || data.id.length>180)
    return "Use a reverse DNS ID like local.capillary.fieldkit.";
  for (const [i,b] of data.blocks.entries()) {
    if (!validLabel(b.label) || lengthOf(b.value)>8192)
      return `Block ${i+1} needs a label up to 256 bytes and initial content up to 8 KiB.`;
    if (b.kind==="Counter" && !/^-?[0-9]{1,6}$/.test(b.value)) return `Block ${i+1} needs a whole number of up to six digits.`;
  }
  if (lengthOf(JSON.stringify(data))>131072) return "Limit the draft to 128 KiB.";
  return "";
}

function simulateControl(c,view) {
  const label = document.createElement("label");
  const input = document.createElement(c.kind==="select"?"select":c.kind==="button"?"button":"input");
  input.disabled = !c.enabled;
  input.setAttribute("aria-label",c.label);
  if (c.kind==="button") {
    input.textContent = c.label;
    input.onclick = ()=>view.control(c,"");
  } else {
    if (c.kind==="toggle") {
      input.type = "checkbox";
      input.checked = c.value==="true";
    } else if (c.kind==="select") input.innerHTML = options(c.items,c.value);
    else {
      input.type = c.kind;
      input.value = c.value;
      input.placeholder = c.label;
    }
    input.oninput = ()=>view.control(c,c.kind==="toggle"?String(input.checked):input.value);
  }
  label.append(input);
  if (c.kind==="toggle") label.append(c.label);
  if (c.kind==="select") label.prepend(c.label);
  return label;
}

function refreshBuilder(restart=true) {
  const w = currentWindow(), data = appData(w), error = validateApp(w,data);
  const selected = $("#block-index").selectedOptions[0], block = data.blocks[w.app.index];
  selected.textContent = `${w.app.index+1}. ${block.kind} · ${block.label}`;
  $("#create").disabled = Boolean(error || state.running);
  $("#app-error").textContent = error;
  if (!restart) return;
  const preview = $(".app-page");
  const view = mountPage(preview,data);
  for (const region of regions) {
    const group = $("#live-"+region);
    group.replaceChildren(...data.window[region].map(c=>simulateControl(c,view)));
    if (region==="settings" && group.childElementCount) group.prepend("Settings");
  }
  // Keep the edited block in view without moving the surrounding inspector.
  const row = preview.children[w.app.index];
  const bounds = preview.getBoundingClientRect(), item = row.getBoundingClientRect();
  if (item.top<bounds.top || item.bottom>bounds.bottom)
    preview.scrollTop += item.top-bounds.top-12;
}

document.addEventListener("input",event=>{
  if (!$("#create")) return;
  const {id,value} = event.target, app = currentWindow().app;
  if (id==="block-label") app.blocks[app.index].label = value;
  else if (id==="block-value") app.blocks[app.index].value = value;
  else if (id==="app-name") app.name = value;
  else if (id==="app-id") app.id = value;
  else if (id==="accent") app.accent = value;
  else return;
  refreshBuilder(!id.startsWith("app-"));
});
document.addEventListener("change",event=>{
  if (event.target.id==="block-index") {
    currentWindow().app.index = +event.target.value;
    redrawDraft("#block-index");
  }
});
document.addEventListener("click",event=>{
  const b = event.target.closest("button");
  if (!b || !$("#mode")) return;
  const d = draft(), w = currentWindow(), app = w.app;
  if (b.id==="mode" || b.id==="edit-native") {
    d.building = !d.building;
    redrawDraft("#mode");
  } else if (b.id==="example") {
    d.index = d.windows.push(packingExample(nextId(d.windows,"kit")))-1;
    d.selected = null;
    d.building = true;
    redrawDraft("#block-index");
  } else if (b.id==="add-block") {
    app.index = app.blocks.push(newBlock($("#new-block").value))-1;
    redrawDraft("#block-label");
  } else if (b.dataset.shift || b.id==="delete-block") {
    const [block] = app.blocks.splice(app.index,1);
    if (b.dataset.shift) {
      app.index += Number(b.dataset.shift);
      app.blocks.splice(app.index,0,block);
    } else app.index = Math.min(app.index,app.blocks.length-1);
    redrawDraft("#block-index");
  } else if (b.id==="reset-preview") refreshBuilder();
  else if (b.id==="create") request("create",JSON.stringify(appData(w)));
});
