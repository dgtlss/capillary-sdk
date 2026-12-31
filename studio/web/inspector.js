"use strict";

const inspection = {view:"Components", window:"", plugin:""};

function inspectComponents(report) {
  if (!report) return `<div class="panel db-empty">${icon("Inspector")}<h2>Inspect window declarations</h2>
    <p>Read native controls, menus, bindings and window grants from the project. Inspecting runs its Blood configuration after confirmation. Your designer drafts stay separate.</p>
    ${button("components","Inspect project…","","","primary")}</div>`;
  const w = report.windows.find(row=>row.id===inspection.window) || report.windows[0];
  inspection.window = w.id;
  const choices = report.windows.map(row=>`<button data-window="${esc(row.id)}" aria-pressed="${w===row}">
    <strong>${esc(row.title)}</strong><span>${esc(row.id)} · ${row.visible?"Visible":"Hidden"}</span></button>`);
  const groups = [["controls","Native controls"],["toolbar","Toolbar"],["sidebar","Sidebar"],["settings","Settings"]];
  const sections = groups.filter(([key])=>w[key].length).map(([key,label])=>
    head(label)+`<ul class="plugin-access">${w[key].map(c=>{
      const detail = [c.kind, c.enabled?"Enabled":"Disabled", c.state && "State "+c.state, c.row && "Row "+c.row,
        c.submit && "Submits to "+c.submit].filter(Boolean);
      return `<li><strong>${esc(c.label)}</strong> · <code>${esc(c.id)}</code><span>${esc(detail.join(" · "))}</span></li>`;
    }).join("")}</ul>`).join("");
  const menu = report.menu.map(m=>`<li>${esc(m.menu)} → ${esc(m.label)} · <code>${esc(m.id)}</code></li>`).join("");
  return inspectorGrid("Windows", choices, `
    <div class="plugin-meta">${esc(w.id)} · ${esc(w.width)} × ${esc(w.height)} · ${esc(w.page)}</div>
    <h2>${esc(w.title)}</h2>
    ${head("Window access",'<button class="link" id="inspect-logs">View window logs'+icon("next")+'</button>')}
    ${pair("Commands",w.commands.join(", ") || "None")}
    ${pair("Permissions",w.permissions.join(", ") || "None")}
    ${w.states.length?pair("Shared state",w.states.join(", ")):""}
    ${w.compute.length?pair("Compute",w.compute.join(", ")):""}
    ${sections || "<p>No native controls declared.</p>"}
    ${menu?head("App menu")+'<ul class="plugin-access">'+menu+'</ul>':""}`);
}

function inspectorGrid(label, choices, detail) {
  return `<div class="plugin-grid">
    <div class="panel plugin-list" role="group" aria-label="${label}"><div role="status">${label} · ${choices.length}</div>${choices.join("")}</div>
    <section class="panel plugin-detail" aria-label="Inspection details">${detail}</section></div>`;
}

function inspectPlugins(report) {
  const {items, error, verified} = state.project.plugins;
  if (error) return blank(esc(error));
  if (!items.length) return blank("This project has no locked plugins. "+jump("Plugins","Browse the directory"));
  const selected = items.find(row=>row.name===inspection.plugin) || items[0];
  inspection.plugin = selected.name;
  const choices = items.map(row=>`<button data-locked="${esc(row.name)}" aria-pressed="${row===selected}">
    <strong>${esc(row.title)}</strong><span>${esc(row.version)} · ${row.requirement?"Direct":"Dependency"}</span></button>`);
  const entry = state.directory?.find(p=>p.name===selected.name && p.version===selected.version);
  const parents = items.filter(row=>row.dependencies[selected.name]).map(row=>row.name);
  const dependencies = Object.entries(selected.dependencies).map(([k,v])=>k+" "+v);
  const configured = {...services(state.project.config),updates:state.project.config.updates};
  const grantRows = [["permissions","Permission"],["commands","Command"]].flatMap(([key,label])=>
    selected[key].map(name=>{
      const windows = report?.windows.filter(w=>w[key].includes(name)).map(w=>w.id);
      const service = grantGroups.Services.find(([id])=>id===name)?.[2];
      const known = key==="commands" || Object.values(grantGroups).flat().some(([id])=>id===name);
      const status = !known ? "Review app configuration" : !windows ? "Window grants not inspected" :
        windows.length ? "Granted in "+windows.join(", ") : "No matching window grant";
      return `<li>${label} · <code>${esc(name)}</code><span>${esc(status)}${service ? enabled(configured[service])?" · Service on":" · Service off":""}</span></li>`;
    }));
  return head(verified?"Sources match lock":"Lock metadata only",button("verify-plugins","Verify sources","check")) +
    inspectorGrid("Locked plugins",choices,`
    <div class="plugin-meta">${esc(selected.types.join(" + "))} · ${esc(selected.license)}</div>
    <h2>${esc(selected.title)} <small>v${esc(selected.version)}</small></h2>
    <code>${esc(selected.name)}</code>
    ${pair("Requirement",selected.requirement || "Transitive")}
    ${pair("Dependencies",dependencies.join(", ") || "None")}
    ${parents.length?pair("Required by",parents.join(", ")):""}
    ${pair("Catalog",!entry?"Version outside directory":entry.sha256!==selected.sha256?"Hash mismatch":
      entry.verified?"Matching hash · Verified publisher":"Matching hash · Unverified publisher")}
    ${(entry?.advisories||[]).map(message=>`<p class="warn">${esc(message)}</p>`).join("")}
    ${head("Requested access")}
    ${grantRows.length?'<ul class="plugin-access">'+grantRows.join("")+'</ul>':"<p>No permissions or commands declared.</p>"}
    <details><summary>Source and checksum</summary><code>${esc(selected.repository)}</code><br>
      SHA-256 <code>${esc(selected.sha256)}</code></details>`);
}

function inspector() {
  const report = state.reports.components;
  const plugins = inspection.view==="Plugins";
  const tabs = ["Components","Plugins"].map(view=>`<button data-inspection="${view}" aria-pressed="${inspection.view===view}">${view}</button>`).join("");
  const description = report ? head("Snapshot · "+esc(date(report.time)),button("components","Inspect again…","refresh")) :
    plugins ? head("Compare window grants",button("components","Inspect project…")) : "";
  const latest = state.profiles[0];
  return `<div class="editor-top"><h1>Inspector</h1><div class="plugin-views" role="group" aria-label="Inspector views">${tabs}</div></div>
    ${description}
    ${plugins?inspectPlugins(report):inspectComponents(report)}
    ${head("Project diagnostics",jump("Development","Debug console"))}
    <div class="panel settings">${latest ? pair("Latest median startup · #"+latest.number,profileValue("startupMs", latest.metrics.startupMs)) : ""}
    ${jump("Performance",latest?"Review profile":"Measure startup")}</div>`;
}

document.addEventListener("click",event=>{
  const b = event.target.closest("button");
  if (!b) return;
  if (b.id==="inspect-logs") {
    logFilter.window = inspection.window;
    logFilter.text = "";
    logFilter.level = "All";
    navigate("Development");
    $("#log-search").focus();
  } else if (b.dataset.inspection || b.dataset.locked || b.dataset.window) {
    if (b.dataset.inspection) inspection.view = b.dataset.inspection;
    if (b.dataset.locked) inspection.plugin = b.dataset.locked;
    if (b.dataset.window) inspection.window = b.dataset.window;
    const list = b.closest(".plugin-list");
    const scroll = list?.scrollTop;
    render();
    if (list) $(".plugin-list").scrollTop = scroll;
    $(list?'.plugin-list [aria-pressed="true"]':'.plugin-views [aria-pressed="true"]').focus();
  }
});
