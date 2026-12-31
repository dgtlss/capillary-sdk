"use strict";
const $ = selector => document.querySelector(selector);
const paths = {
  Overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  Designer: "M3 4h18v16H3zM3 9h18M9 9v11M6 6.5h.1M9 6.5h.1",
  Security: "M5 4h14v16H5zM9 9l1.5 1.5L15 6M9 14h6m-6 3h4",
  Permissions: "M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6",
  Database: "M3 6a9 4 0 1 0 18 0 9 4 0 1 0-18 0v12a9 4 0 1 0 18 0V6M3 12a9 4 0 1 0 18 0",
  Releases: "M12 15V2m-5 5 5-5 5 5M4 13v7h16v-7",
  Manifest: "M9 3H7Q5 3 5 6v3q0 3-3 3 3 0 3 3v3q0 3 2 3h2M15 3h2q2 0 2 3v3q0 3 3 3-3 0-3 3v3q0 3-2 3h-2",
  Plugins: "m9 8 7 7m-2-7 5-5m-1 9 4-5M8 9l-3 3q-4 4 0 7t7-1l3-3M2 22l3-3",
  Development: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm2 5 3 3-3 3m6 0h4",
  Builds: "m3 7 9-5 9 5v10l-9 5-9-5Zm0 0 9 5 9-5m-9 5v10M7.5 4.5l9 5",
  Signing: "M12 16a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm-4-1-1 7 5-3 5 3-1-7M9 9l2 2 4-4",
  Updates: "M4 10V5m0 5h5m11 4v5m0-5h-5M4 10a8.3 8.3 0 0 1 15-3M20 14a8.3 8.3 0 0 1-15 3",
  Inspector: "M10 18a8 8 0 1 1 0-16 8 8 0 1 1 0 16Zm6-2 6 6M6 7h8M6 11h5",
  Performance: "M2 13h5l3-9 4 16 3-9h5",
  Crashes: "M3 7v10l6 5h7l5-5V7l-5-5H9ZM12 7v6m0 4v-.4",
  folder: "M3 7V5q0-1 2-1h5l2 3h8q1 0 1 2v9q0 2-2 2H5q-2 0-2-2Zm0 3h18",
  open: "M3 10V6q0-2 2-2h5l2 3h8q1 0 1 2v9q0 2-2 2H5q-2 0-2-2Zm9 1v6m-3-3h6",
  chevrons: "m8 9 4-4 4 4m0 6-4 4-4-4",
  next: "m9 6 6 6-6 6",
  play: "M6 4l13 8-13 8Z",
  stop: "M5 5h14v14H5Z",
  check: "m5 12 5 5L20 7",
  refresh: "M20 4v6h-6M20 10a8.3 8.3 0 1 0-.7 6",
  archive: "M3 4h18v5H3zm2 5v11h14V9m-10 4h6",
  system: "M12 21a9 9 0 1 0 0-18 9 9 0 1 0 0 18Zm0-18v18",
  light: "M17 12a5 5 0 1 0-10 0 5 5 0 0 0 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  dark: "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z",
};
const groups = {Project:["Overview","Manifest","Designer","Permissions","Plugins","Security","Database","Development"],
  Distribution:["Releases","Builds","Signing","Updates"], Diagnostics:["Inspector","Performance","Crashes"]};
const titles = {Security:"Security Centre", Designer:"Window designer", Releases:"Release dashboard", Signing:"Certificates & signing", Updates:"Update channels", Crashes:"Crash reports"};
const pluginList = [
  ["sqlite","SQLite",".SQLite"], ["fs","File system",".FileSystem"], ["secure","Secure storage",".Secure"],
  ["notifications","Notifications",".Notifications"], ["single-instance","Single instance","App-wide"],
  ["http","HTTP hosts",".HTTP"], ["process","Bundled helpers",".Process"]
];
let state, page = "Overview", channel = "stable", pending = false, timer;
const esc = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const icon = key => `<svg class="symbol" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[key]}"/></svg>`;
const bytes = n => n >= 1048576 ? (n/1048576).toFixed(2)+" MiB" : n >= 1024 ? (n/1024).toFixed(1)+" KiB" : n+" B";
const date = n => new Date(n*1000).toLocaleString(undefined, {day:"numeric", month:"short", year:"numeric", hour:"2-digit",minute:"2-digit"});
const blocked = id => state.running && !["stop","db-close","clear-console"].includes(id);
const button = (id, label, symbol="", value="", cls="", disabled=false) =>
  `<button class="${cls}" data-action="${id}" data-value="${value}" ${disabled || blocked(id) ? "disabled":""}>${symbol ? icon(symbol):""}${label}</button>`;
const jump = (target, label) => `<button class="link" data-page="${target}">${label}${icon("next")}</button>`;
const head = (title, command="") => `<div class="section"><h2>${title}</h2>${command}</div>`;
const pair = (label, value) => `<div class="pair"><span>${label}</span><strong>${esc(value)}</strong></div>`;
const table = (labels, rows) => `<div class="panel"><table><thead><tr>${labels.map(l=>`<th>${l}</th>`).join("")}</tr></thead>
  <tbody>${rows.map(row=>`<tr>${row.map(v=>`<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const blank = message => `<div class="panel empty">${message}</div>`;
const tab = name => titles[name] || name;
const services = c => ({...c.services, notifications:c.desktop?.notifications, "single-instance":c.desktop?.singleInstance});
const enabled = value => Array.isArray(value) ? Boolean(value.length) : Boolean(value);
const signedPlatform = () => ["macos","windows"].includes(state.platform);

function builds(rows) {
  if (!rows.length) return blank("No local outputs yet. Build or package this project to see its files here.");
  return table(["Output","Target","Size","Modified"], rows.map(row => [
    `<div class="artifact">${icon(row.kind === "Archive" ? "archive" : row.kind === "Receipt" ? "Manifest" : "Builds")}${esc(row.name)}</div>`,
    esc(row.channel), row.size === null ? "—" : bytes(row.size), date(row.modified)]));
}

function composition(files) {
  if (!files.length) return blank("No source files found.");
  const size = files.reduce((num,file)=>num+file.size,0), count = files.reduce((num,file)=>num+file.count,0);
  let offset = 0;
  const parts = files.map((file,i) => {
    const width = size ? 100*file.size/size : 0;
    const result = `<rect class="swatch${i}" x="${offset}%" width="${width}%" height="100%"/>`;
    offset += width;
    return result;
  });
  return `<section class="panel source">${head("Source files",`<span>${count} files · ${bytes(size)}</span>`)}
    <svg aria-hidden="true" class="bar" width="100%" height="14">${parts.join("")}</svg>
    ${files.map((file,i)=>`<div class="file"><i class="swatch${i}"></i>${esc(file.label)}<span>${file.count} file${file.count === 1 ? "" : "s"}</span><strong>${bytes(file.size)}</strong></div>`).join("")}
    </section>`;
}

function overview(project, c) {
  const item = (key,label,value) => `<button class="route" data-page="${key}">${icon(key)}${label}<span>${esc(value)}</span>${icon("next")}</button>`;
  return `<div class="identity">${project.icon ? `<img width="74" height="74" src="${esc(project.icon)}" alt="">` : `<div class="monogram">${esc(c.name[0])}</div>`}
    <div><h1>${esc(c.name)} <small>v${esc(c.version)}</small></h1><code>${esc(c.id)}</code></div>
    ${button("check","Check project","check")}</div>
    ${project.warnings.map(w=>`<p class="warn">${esc(w)}</p>`).join("")}
    <div class="columns">${composition(project.files)}
    <section class="panel workspace">${head("Workspace")}
      ${item("Manifest","Manifest","capillary.json")}
      ${item("Plugins","Plugins",c.plugins ? Object.keys(c.plugins).length+" declared" : Object.values(services(c)).filter(enabled).length+" enabled")}
      ${item("Security","Security",securityReadiness(state.reports.security))}
      ${item("Development","Dev session",state.running === "dev" ? "Active" : "Idle")}
      ${item("Signing","Release defaults",signedPlatform() ? state.defaults ? "Found":"Missing" : "Unavailable")}
      ${item("Updates","Updates",c.updates ? "Configured":"Off")}
    </section></div>
    ${head("Recent outputs",jump("Builds","View builds"))}${builds(project.builds.slice(0,4))}`;
}

function builtins(c) {
  const values = services(c);
  return `<p>Enable a plugin in the manifest, then grant access to each trusted window in <code>src/main.blood</code>.</p>` +
    jump("Permissions","Edit window permissions") + table(["Plugin","Window grant","Manifest",""], pluginList.map(([key,label,grant])=>{
      const value = values[key], on = enabled(value), list = ["process","http"].includes(key);
      return [label,`<code>${grant}</code>`,list && on ? esc(value.join(", ")) : on ? "Enabled" : "Off",
        list ? "CLI only" : button(on ? "remove":"add",on ? "Disable…":"Enable…","",key)];
    })) + `<p>Use <code>capillary add http --host</code> or <code>capillary add process --executable</code> in the project folder to set explicit allowlists.</p>` +
    head("Blood packages") + (c.packages?.length ? c.packages.map(path=>pair("Package",path)).join(""):blank("No local package dependencies."));
}

function releases(project, c) {
  const platform = {macos:"macOS", windows:"Windows"}[state.platform] || state.platform;
  const latest = state.history.find(entry=>entry.kind==="release");
  const rows = ["stable","beta","nightly"].map(key=>{
    const outputs = project.builds.filter(row=>row.channel.toLowerCase()===key);
    const receipt = project.receipts?.[key] || (signedPlatform()?"No receipt":"Unavailable");
    return [capital(key), outputs.length, esc(receipt),
      `<button data-review="${key}">Review ${key}</button>`];
  });
  const link = (label,value,target)=>`<button class="route" data-page="${target}">${icon(target)}${label}<span>${esc(value)}</span>${icon("next")}</button>`;
  return head(esc(c.name)+" · v"+esc(c.version),`<span>${esc(platform)} · ${esc(state.arch)}</span>`)+
    `<section class="panel release-status">
    ${link("Project version",c.version,"Manifest")}
    ${link("Security Centre",securityReadiness(state.reports.security),"Security")}
    ${link("Signing defaults",signedPlatform()?state.defaults?"File found":"Missing":"Unsupported","Signing")}
    ${link("Signing identities",signedPlatform()?state.identities??"Not checked":"Unavailable","Signing")}
    ${link("Automatic updates",c.updates?"Configured":"Off","Updates")}
    </section>`+head("Local distribution",jump("Builds","All outputs"))+
    table(["Channel","Files","Current version",""],rows)+
    `<p>The current version check covers the host receipt and listed files. Signatures and hashes are unchecked. Review a channel to sign locally.</p>`+
    (latest?pair("Last signing task",capital(latest.detail)+" · "+latest.status+" · "+date(latest.started)):"")+
    head("Prepare locally",`<div class="actions">${button("check","Check…","check")}${button("package","Package…","archive")}${button("build","Build…","Builds")}</div>`);
}

function databaseView(c) {
  const db = state.database;
  const title = `<div class="editor-top"><h1>Database</h1>${button("db-open",db?"Choose another…":"Choose SQLite file…","folder","","primary")}</div>`;
  const config = state.project.db;
  const info = config?.configured ? head("Project database")+`<div class="panel settings">
      ${pair("Driver",config.driver)}${pair("Pool",config.pool.maxOpen+" open · "+config.pool.maxIdle+" idle")}
      ${pair("Migrations",config.migrations.join(", ")||"None")}${pair("Statements",config.statements.join(", ")||"None")}</div>` : "";
  if (!db) return title+`<div class="panel db-empty">${icon("Database")}<h2>Read-only SQLite browser</h2>
    <p>Choose a closed database or a standalone backup to share its contents with Studio. Close the file or switch projects to clear the preview.</p>
    <code>services.sqlite · ${c.services?.sqlite?"Enabled":"Off"}</code></div>`+info;
  const summary = head(esc(db.file),button("db-close","Close file"))+
    `<p>Read only · ${bytes(db.size)} · ${db.tables.length} table${db.tables.length===1?"":"s"}</p>`;
  if (!db.tables.length) return title+summary+blank("No ordinary user tables found.")+info;
  const cell = value=>value===null?"<em>NULL</em>":typeof value==="object"?
    "<em>BLOB · "+bytes(value.bytes)+"</em>":esc(value);
  return title+summary+`<div class="section"><label>Table <select id="db-table" ${state.running?"disabled":""}>
    ${options(db.tables,db.tables[db.selected])}</select></label>
    <div class="actions">${button("db-back","Previous","","","",!db.offset)}
    ${button("db-next","Next","","","",!db.more)}</div></div>
    <div class="grid-scroll" tabindex="0" role="region" aria-label="Table preview">
    ${table(db.columns.map(col=>esc(col.name)+"<br><code>"+esc(col.type || "Any")+(col.primary?" · PK":"")+"</code>"),
      db.rows.map(row=>row.map(cell)))}</div>
    <p>${db.rows.length?"Rows "+(db.offset+1)+"–"+(db.offset+db.rows.length):"Empty table"} · Text limited to 160 characters${db.wide?" · First 32 columns":""}</p>`+info;
}

function distribution(project, c) {
  const allowed = signedPlatform() && state.defaults;
  const filter = project.builds.filter(row=>row.channel.toLowerCase() === channel);
  const choice = `<label>Channel <select id="channel">${["stable","beta","nightly"].map(name=>`<option ${channel === name ? "selected":""}>${name}</option>`).join("")}</select></label>`;
  return `${head("Signed release",choice)}<div class="panel settings">
    ${pair("Update directory",c.updates ? c.updates.url.replace(/[/]$/, "") + (channel === "stable" ? "" : "/"+channel) : "Not configured")}
    ${pair("Output folder",".capillary/distribution/"+(channel === "stable" ? "" : channel+"/"))}
    ${pair("Release defaults",signedPlatform() ? state.defaults ? "File found":"Missing" : "Unsupported platform")}
    <p>${state.platform === "macos" ? "Signing sends the app and disk image to Apple for notarization. " : ""}Studio never publishes downloads.</p>
    ${allowed ? button("release","Sign release…","Signing",channel) : jump("Signing","Review signing setup")}</div>
    ${head("Channel history")}${filter.length ? builds(filter) : blank("No local releases for this channel.")}`;
}

let logFilter = {text:"", level:"All", window:""};

function consoleView() {
  const debug = state.running==="dev" && state.detail==="debug";
  return head("Debug console", debug ? button("stop","Stop Debug","stop") :
    button("debug","Run with console…","play","","primary")) +
    `<p>Capture renderer logs, errors and reloads for this run. Messages may contain sensitive data.
       Use Command or Control + Shift + I in the running app to inspect bridge calls.</p>
    <div class="editor-top"><span class="plugin-meta" id="log-count"></span>${jump("Inspector","Inspect components")}</div>
    <div class="log-tools">
      <input type="search" aria-label="Filter console" placeholder="Filter by message or window" id="log-search" value="${esc(logFilter.text)}">
      ${logFilter.window?`<button id="log-window" aria-label="Clear window filter">${esc(logFilter.window)} ×</button>`:""}
      <label>Level<select id="log-level">${options(["All","Warnings","Errors","Watcher"],logFilter.level)}</select></label>
      ${button("clear-console","Clear")}
    </div>
    <div id="logs" class="panel" role="region" aria-label="Latest 80 entries, newest first" tabindex="0"></div>`;
}

function refreshConsole() {
  logFilter.text = $("#log-search").value;
  logFilter.level = $("#log-level").value;
  const search = logFilter.text.toLowerCase();
  const levels = {Errors:["uncaught","error"],Warnings:["warn"],Watcher:["watch"]}[$("#log-level").value];
  const matches = state.logs.filter(row=>(!logFilter.window || row.window===logFilter.window) && (!levels || levels.includes(row.level)) &&
    (row.window+" "+row.message).toLowerCase().includes(search));
  const errors = matches.filter(row=>["error","uncaught"].includes(row.level)).length;
  const warnings = matches.filter(row=>row.level==="warn").length;
  $("#log-count").textContent = matches.length+" of "+state.logs.length+" entries · "+errors+" errors · "+warnings+" warnings";
  $("#logs").innerHTML = matches.reverse().map(row=>
    `<div class="log-entry"><time>${new Date(row.time*1000).toLocaleTimeString()}</time>
     <strong class="${["error","warn","uncaught"].includes(row.level)?"warn":""}">${esc(row.level)}</strong>
     <span>${esc(row.window)}</span><code>${esc(row.message)}</code></div>`).join("") ||
    `<p>${state.logs.length?"No matching entries.":state.running==="dev"&&state.detail==="debug"?
      "Waiting for messages…":"Choose Run with console to capture messages."}</p>`;
}
document.addEventListener("input",event=>{
  if (["log-search","log-level"].includes(event.target.id)) refreshConsole();
});

function content() {
  const project = state.project, c = project.config;
  if (!c) return `<h1>Project unavailable</h1><p>${esc(project.path)}</p><p class="warn">${esc(project.error)}</p>${button("open","Open another project","open")}`;
  if (page === "Overview") return overview(project,c);
  const title = `<h1>${tab(page)}</h1>`;
  switch (page) {
    case "Manifest": return title + head("capillary.json",button("types","Generate types…")) +
      `<pre class="panel">${esc(JSON.stringify(c,null,2))}</pre>` + pair("Location",project.path) +
      head("Increment version",`<div class="actions">${["patch","minor","major"].map(part=>
        button("version",part[0].toUpperCase()+part.slice(1)+"…","",part)).join("")}</div>`);
    case "Designer": return designer();
    case "Security": return securityView();
    case "Permissions": return permissions(c);
    case "Database": return databaseView(c);
    case "Releases": return title + releases(project,c);
    case "Plugins": return plugins(c);
    case "Development": return title + consoleView() + head("Live reload") +
      `<div class="panel settings">${pair("Dev session",state.running === "dev" ? state.watcher : "Idle")}
        ${pair("Frontend",c.frontend || "web")}${pair("Blood sources","src/")}
        <p>Run Dev starts the SDK watcher. Web edits reload the page and Blood edits rebuild the app. Closing Studio stops its watcher.</p></div>` +
        head("This session") + (state.history.length ? table(["Task","Started","Result"], state.history.map(row=>[
          esc(row.kind+" "+row.detail), date(row.started), esc(row.status)])) : blank("Completed tasks appear here."));
    case "Builds": return title + head("Local outputs",`<div class="actions">${button("package","Package…","archive")}${button("build","Build…","Builds","","primary")}</div>`) +
      builds(project.builds) + head("Distribution") + jump("Updates","Choose a channel and sign a release");
    case "Signing": return title + (!signedPlatform() ? blank("Signing is available on macOS and Windows.") :
      head(state.platform === "macos" ? "Developer ID Application":"Current user certificates",button("certificates","Check certificates")) +
      `<div class="panel settings">${pair("Code signing identities",state.identities ?? "Not checked")}
      ${pair("Release defaults",state.defaults ? "File found":"Missing")}
      ${pair("Key storage",state.platform === "macos" ? "macOS Keychain":"Windows certificate store")}
      <p>Configure <code>~/.config/capillary/release.json</code> with your ${state.platform === "macos" ? "identity and notary profile name" : "certificate thumbprint"}. The SDK validates these settings during signing. Studio only checks for the file and counts identities.</p>
      ${jump("Updates","Review release channels")}</div>`);
    case "Updates": return title + distribution(project,c);
    case "Inspector": return inspector();
    case "Performance": return performanceView(c);
    case "Crashes": {
      const reports = state.reports.crashes;
      return title + head("Local reports",button("crashes","Scan reports…","refresh")) +
        (reports?.length ? table(["Date","Cause","Version"],reports.map(r=>[esc(r.date),esc(r.cause),esc(r.version || "—")])) :
          blank(reports ? "No matching local reports found." : "Scan this computer for crash summaries. Studio sends nothing."));
    }
  }
}

function status(message, failed=false) {
  const node = $("#status");
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle("warn",failed);
}

function render() {
  const focus = document.activeElement;
  const restoreFocus = document.body.dataset.page===page && $("main").contains(focus);
  const {project, running} = state;
  const active = running === "dev";
  const name = project.config?.name || "Unavailable";
  $("#open").disabled = Boolean(running);
  $("#sdk").innerHTML = `Capillary ${esc(state.sdk)}<br><span>Blood ${esc(state.blood)}</span>`;
  $("header").innerHTML = `<label class="picker" title="${esc(project.path)}">${icon("folder")}<b>${esc(name)}</b>${icon("chevrons")}
    <select aria-label="Select project" id="projects" ${running ? "disabled":""}>
    ${state.projects.map((p,i)=>`<option value="${i}" ${i === state.selected ? "selected":""}>${esc(p.name)} — ${esc(p.path)}</option>`).join("")}
    <option value="open">Open project…</option></select></label>
    ${icon("next")}<strong>${tab(page)}</strong><div class="actions">
    <button class="bare" title="Refresh project" aria-label="Refresh project" data-action="refresh" ${running ? "disabled":""}>${icon("refresh")}</button>
    ${button(active ? "stop":"dev",active ? "Stop Dev":"Run Dev",active ? "stop":"play","",active ? "stop":"primary",!project.config && !active)}</div>`;
  document.querySelectorAll("nav button").forEach(b=>{
    b.tabIndex = b.dataset.page===page ? 0 : -1;
    b.setAttribute("aria-current", b.dataset.page===page ? "page":"false");
  });
  $("article").innerHTML = content();
  if ($("#window-id")) refreshDraft();
  if ($("#logs")) refreshConsole();
  if ($(".plugin-list")) revealPlugin();
  $("article").inert = Boolean($("#window-id") && running==="inspect");
  if (restoreFocus) {
    const replacement = focus.id ? document.getElementById(focus.id) :
      focus.dataset.grant ? $(`[data-grant="${focus.dataset.grant}"]`) :
      focus.dataset.action ? $(`[data-action="${focus.dataset.action}"][data-value="${focus.dataset.value}"]`) : null;
    if (running==="security-inspect" && replacement?.disabled) $("#scroll").focus({preventScroll:true});
    else replacement?.focus({preventScroll:true});
    if (replacement && focus.selectionStart!=null)
      replacement.setSelectionRange(focus.selectionStart,focus.selectionEnd);
  }
  const task = running==="security-inspect" ? "Inspecting windows and scanning "+name : running==="profile" ? "Profiling "+name : `Running capillary ${running} ${state.detail}`;
  status(active ? state.watcher : running ? `${task} · Started ${date(state.started)}` : state.notice,state.failed);
  document.body.dataset.page = page;
}

function navigate(target) {
  if (!state) return;
  page = target;
  render();
  $("#scroll").scrollTop = 0;
  const current = $('nav [aria-current="page"]');
  current?.scrollIntoView({block:"nearest"});
}

async function read(sequence) {
  clearTimeout(timer);
  const packet = await capillary.invoke("studio.read",state ? String(state.revision):null);
  if (pending && !sequence) return;
  if (!packet) {
    timer = setTimeout(()=>read(sequence).catch(failed),sequence || state?.detail==="debug" ? 250 : 1250);
    return;
  }
  const next = JSON.parse(packet);
  if (sequence && next.sequence !== sequence) {
    timer = setTimeout(()=>read(sequence).catch(failed),250);
    return;
  }
  const changed = state && next.selected !== state.selected;
  const streaming = state?.running==="dev" && next.running==="dev" && !changed && !sequence;
  syncProfiler(next,changed);
  state = next;
  loadDrafts();
  pending = false;
  document.body.removeAttribute("aria-busy");
  if (changed) {
    resetSecurity();
    channel = "stable";
    logFilter = {text:"", level:"All", window:""};
    inspection.window = inspection.plugin = "";
    navigate("Overview");
  } else if (streaming) {
    status(state.watcher);
    if ($("#logs")) {
      refreshConsole();
      $(".settings .pair strong").textContent = state.watcher;
    }
  } else render();
  if (state.running) timer = setTimeout(()=>read().catch(failed),state.detail==="debug" ? 250 : 1300);
}

function failed(error) {
  pending = false;
  document.body.removeAttribute("aria-busy");
  if (!state) {
    $("article").innerHTML = "<h1>Capillary Studio</h1><p id='offline'></p>";
    $("#offline").textContent = error.message;
  } else status(error.message,true);
}

async function request(kind, value="", project=0, table=0, capture=0, entry=0) {
  if (pending || !state || blocked(kind)) return;
  clearTimeout(timer);
  pending = true;
  document.body.setAttribute("aria-busy","true");
  const feedback = {security:"Scanning local files…", "security-inspect":"Waiting for approval to inspect windows…",
    "install-plugin":"Resolving plugins and checking project files…",
    "verify-plugins":"Checking managed sources…", catalog:"Reading the plugin directory…"};
  status(feedback[kind] || (["select","refresh"].includes(kind) ? "Reading project…" : "Waiting for the local SDK…"));
  try {
    const sequence = await capillary.invoke("studio.request",{kind,value,project,table,capture,entry,revision:state.revision});
    await read(sequence);
  } catch (error) { failed(error); }
}

$("nav").innerHTML = Object.entries(groups).map(([label,items])=>`<div class="category">${label}</div>` +
  items.map(name=>`<button data-page="${name}">${icon(name)}${["Signing","Updates","Releases"].includes(name)?name:tab(name)}</button>`).join("")).join("");
$("#open").innerHTML = icon("open");
$("nav").addEventListener("keydown",event=>{
  const buttons = Array.from(document.querySelectorAll("nav button"));
  const index = buttons.indexOf(event.target);
  const target = {ArrowDown:index+1,ArrowUp:index-1,Home:0,End:buttons.length-1}[event.key];
  if (target===undefined || index===-1) return;
  event.preventDefault();
  const next = buttons[Math.min(buttons.length-1,Math.max(0,target))];
  next.focus();
  navigate(next.dataset.page);
});
document.addEventListener("click",event=>{
  const b = event.target.closest("button");
  if (b?.id==="log-window") {
    logFilter.window = "";
    render();
    $("#log-search").focus();
  }
  if (b?.dataset.review) {
    channel = b.dataset.review;
    navigate("Updates");
    $("#channel").focus();
  }
  if (b?.dataset.page) {
    navigate(b.dataset.page);
    if (!b.isConnected) $('nav [aria-current="page"]').focus();
  }
  if (b?.dataset.action) request(b.dataset.action,b.dataset.value,state.selected,0,Number(b.dataset.capture || 0));
});
document.addEventListener("change",event=>{
  const {id,value} = event.target;
  if (id === "projects") {
    event.target.value = state.selected;
    if (value === "open") request("open");
    else request("select","",Number(value));
  }
  if (id === "db-table") {
    const table = event.target.selectedIndex;
    event.target.selectedIndex = state.database.selected;
    request("db-table","",0,table);
  }
  if (id === "channel") {
    channel = value;
    render();
    $("#channel").focus();
  }
});
for (const command of ["open","refresh","dev","build"]) {
  capillary.on(command,()=>request(command === "dev" && state?.running === "dev" ? "stop":command));
}
function theme(mode) {
  document.documentElement.dataset.theme = mode;
  const control = $("#theme");
  control.innerHTML = icon(mode);
  control.title = "Appearance · "+mode+" (click to change)";
  control.setAttribute("aria-label",control.title);
  control.onclick = async ()=>{
    const next = ({system:"light",light:"dark",dark:"system"})[mode];
    try {
      await capillary.invoke("studio.appearance",capital(next));
      theme(next);
    } catch (error) { status(error.message,true); }
  };
}
capillary.on("appearance",value=>theme(value.toLowerCase()));
theme("system");
read().catch(failed);
