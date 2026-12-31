"use strict";

const directory = {view:"Directory", search:"", category:"", name:""};
const platformLabel = name => ({macos:"macOS", windows:"Windows", linux:"Linux"})[name] || name;

function plugins(config) {
  const views = ["Directory", "Built-in services", "Submit a plugin"];
  const header = `<div class="editor-top"><h1>Plugins</h1><div class="plugin-views" role="group" aria-label="Plugin views">
    ${views.map((view,i)=>`<button id="plugin-view-${i}" data-plugin-view="${view}" aria-pressed="${directory.view===view}">${view}</button>`).join("")}
    </div></div>`;
  if (directory.view==="Built-in services") return header + builtins(config);
  if (directory.view==="Submit a plugin") return header + submitPlugin();
  const source = head(state.live?"Signed live catalog":"Bundled catalog",
    `<div class="actions">${state.live?button("catalog","Use bundled","","bundled"):""}
    ${button("catalog",state.live?"Refresh live…":"Load live catalog…","refresh","live")}</div>`);
  if (!state.directory) return header + source + blank("The bundled catalog could not be read. Check your SDK installation.");
  if (!state.directory.length) return header + source + blank("This catalog has no active releases.");
  const categories = [...new Set(state.directory.map(plugin=>plugin.category))].sort();
  if (!categories.includes(directory.category)) directory.category = "";
  return header + source + `<div class="plugin-tools">
    <input type="search" id="plugin-search" aria-label="Search plugins" placeholder="Search plugins, permissions or platforms" value="${esc(directory.search)}">
    <select id="plugin-category" aria-label="Plugin category"><option value="">All categories</option>${options(categories,directory.category)}</select>
    </div><div id="plugin-results">${pluginResults()}</div>`;
}

function pluginResults() {
  const terms = directory.search.trim().toLowerCase().split(/\s+/);
  const matches = state.directory.filter(p=>{
    if (directory.category && p.category!==directory.category) return false;
    const text = [p.title,p.name,p.description,p.category,p.publisher,...p.types,...p.permissions,...p.platforms].join(" ").toLowerCase();
    return terms.every(term=>text.includes(term));
  });
  if (!matches.length) return blank(`<span role="status">No matching plugins.</span> <button class="link" id="plugin-clear">Clear filters</button>`);
  const selected = matches.find(p=>p.name===directory.name) || matches[0];
  directory.name = selected.name;
  return `<div class="plugin-grid">
    <div class="panel plugin-list" role="group" aria-label="Matching plugins">
      <div role="status">${matches.length} plugin${matches.length===1?"":"s"}</div>
      ${matches.map(p=>`<button data-plugin="${esc(p.name)}" aria-pressed="${selected===p}" tabindex="${selected===p?0:-1}">
        <strong>${esc(p.title)}</strong><span>${esc(p.category)}</span></button>`).join("")}
    </div><section class="panel plugin-detail" aria-label="Plugin details">${pluginDetail(selected)}</section></div>`;
}

function permissionReview(plugin) {
  const config = state.project.config, draftWindow = currentWindow();
  const configured = {...services(config), updates:config.updates};
  const grants = Object.values(grantGroups).flat();
  const permissions = plugin.permissions.map(name=>{
    const grant = grants.find(([key])=>key===name);
    let description, status;
    if (grant) {
      const [,label,service] = grant;
      description = label;
      status = draftWindow.permissions.includes(name) ? "In window draft" : "Absent from draft";
      if (service) status += enabled(configured[service]) ? " · Service on" : " · Service off";
    } else {
      description = {Tray:"Use the app’s tray menu",GlobalShortcuts:"Handle system-wide shortcuts",
        Clipboard:"Access clipboard contents"}[name] || "Check the plugin’s documentation";
      status = "Review app configuration";
    }
    return `<li><strong>${esc(name)}</strong> · ${esc(description)}<span>${status}</span></li>`;
  });
  const commands = plugin.commands.map(name=>`<li><code>${esc(name)}</code>
    <span>Command · ${draftWindow.commands.includes(name)?"In window draft":"Absent from draft"}</span></li>`);
  return head("Permission review", jump("Permissions","Window permissions")) +
    (permissions.length || commands.length ?
      `<p>Compared with window draft <code>${esc(draftWindow.id)}</code>. No grants or services change.</p>
      <ul class="plugin-access">${permissions.join("")}${commands.join("")}</ul>` :
      "<p>No permissions or window commands declared.</p>");
}

function pluginCommand(command) {
  return `<div class="plugin-command"><code>${esc(command)}</code>
    <button class="primary" id="plugin-copy" aria-label="Copy command">Copy</button></div>
    <div role="status" id="plugin-note"></div>`;
}

function pluginDetail(p) {
  const requirement = state.project.config.plugins?.[p.name];
  const compatible = p.platforms.includes(state.platform) && p.sdkCompatible;
  const dependencies = Object.entries(p.dependencies).map(([name,version])=>name+" "+version);
  return `<div class="plugin-meta">${p.verified?"Verified publisher":"Unverified publisher"}${p.publisher?" @"+esc(p.publisher):""} · ${esc(p.types.join(" + "))}</div>
    <h2>${esc(p.title)} <small>v${esc(p.version)}</small></h2>
    <code>${esc(p.name)}</code>
    ${requirement?`<span class="plugin-meta"> · In manifest ${esc(requirement)}</span>`:""}
    <p>${esc(p.description)}</p>
    <div class="plugin-meta">${esc(p.platforms.map(platformLabel).join(", "))} · SDK ${esc(p.sdk)} · ${esc(p.license)} · ${bytes(p.size)}</div>
    ${!p.platforms.includes(state.platform)?`<p class="warn">This version does not support ${esc(platformLabel(state.platform))}.</p>`:""}
    ${!p.sdkCompatible?`<p class="warn">Incompatible with Capillary ${esc(state.sdk)}.</p>`:""}
    ${p.advisories.map(message=>`<p class="warn">Advisory · ${esc(message)}</p>`).join("")}
    ${pair("Dependencies",dependencies.join(", ") || "None")}
    ${permissionReview(p)}
    <div class="install-tools">
      <button class="primary" id="plugin-install" ${!compatible || state.running?"disabled":""}>${requirement===p.version?"Verify or restore":"Install v"+esc(p.version)}…</button>
      <button id="plugin-inspect" class="link">Inspect project plugins${icon("next")}</button>
    </div>
    <p>Review the source and resolved dependencies before trusting them. Installation pins this version in <strong>${esc(state.project.config.name)}</strong>. Code can run with your app’s access.</p>
    <details><summary>Source and checksum</summary>
      <code>${esc(p.repository)}</code><br>${state.live?"":`SDK folder <code>registry/community/${esc(p.name.slice(1))}/${esc(p.version)}</code><br>`}SHA-256 <code>${esc(p.sha256)}</code></details>
    ${head("CLI command")}
    ${pluginCommand("capillary add "+p.name+"@"+p.version+(state.live?" --registry live":""))}`;
}

function submitPlugin() {
  return head("Submit for public review") + `<section class="panel plugin-detail">
    <h2>Prepare your plugin</h2>
    <p>Include a <code>plugin.json</code> manifest, a README with usage and settings, and tests. Review the declared permissions and dependencies.</p>
    <p>From the plugin folder, run <code>capillary plugin check</code> and <code>capillary plugin test</code> on your own trusted code.</p>
    ${head("Create a submission link")}
    <p>Run this command in the same folder. Open the link it prints, review the public GitHub issue and submit it yourself.</p>
    ${pluginCommand("capillary plugin publish")}</section>`;
}

// Scroll the result list independently so a search never moves the input out of view.
function revealPlugin() {
  const selected = $('.plugin-list [aria-pressed="true"]');
  if (selected) {
    const list = selected.parentElement;
    if (selected.offsetTop + selected.offsetHeight > list.clientHeight)
      list.scrollTop = selected.offsetTop - (list.clientHeight - selected.offsetHeight)/2;
  }
}

document.addEventListener("keydown",event=>{
  if (!event.target.dataset.plugin) return;
  const list = event.target.parentElement;
  const target = {ArrowDown:event.target.nextElementSibling, ArrowUp:event.target.previousElementSibling,
    Home:list.querySelector("button"), End:list.lastElementChild}[event.key];
  if (!target?.dataset?.plugin) return;
  event.preventDefault();
  target.click();
  target.focus();
});
document.addEventListener("input",event=>{
  if (event.target.id!=="plugin-search") return;
  directory.search = event.target.value;
  $("#plugin-results").innerHTML = pluginResults();
  revealPlugin();
});
document.addEventListener("change",event=>{
  if (event.target.id!=="plugin-category") return;
  directory.category = event.target.value;
  $("#plugin-results").innerHTML = pluginResults();
  revealPlugin();
});
document.addEventListener("click",async event=>{
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.pluginView || button.id==="plugin-clear") {
    if (button.id==="plugin-clear") directory.search = directory.category = "";
    else directory.view = button.dataset.pluginView;
    render();
    $(button.id==="plugin-clear"?"#plugin-search":"#"+button.id).focus();
  } else if (button.dataset.plugin) {
    directory.name = button.dataset.plugin;
    const previous = $('.plugin-list [aria-pressed="true"]');
    previous.setAttribute("aria-pressed","false");
    previous.tabIndex = -1;
    button.setAttribute("aria-pressed","true");
    button.tabIndex = 0;
    const detail = $(".plugin-detail");
    detail.innerHTML = pluginDetail(state.directory.find(p=>p.name===directory.name));
    if (detail.getBoundingClientRect().top < $("#scroll").getBoundingClientRect().top)
      detail.scrollIntoView({block:"start"});
  } else if (button.id==="plugin-install") {
    const entry = state.directory.findIndex(p=>p.name===directory.name)+1;
    if (entry) request("install-plugin","",state.selected,0,0,entry);
  } else if (button.id==="plugin-inspect") {
    inspection.view = "Plugins";
    inspection.plugin = directory.name;
    navigate("Inspector");
  } else if (button.id==="plugin-copy") {
    const note = $("#plugin-note");
    try {
      await capillary.clipboard.writeText($(".plugin-command code").textContent);
      note.textContent = "Command copied.";
    } catch (error) { note.textContent = error.message; }
  }
});
