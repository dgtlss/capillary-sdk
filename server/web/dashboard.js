"use strict";

const $ = id => document.getElementById(id);
let token = "", tab = "files", data;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function bytes(n) {
  let index = 0;
  while (n >= 1024 && index < 5) { index++; n /= 1024; }
  return Number(n.toFixed(1)) + " " + ["B", "KiB", "MiB", "GiB", "TiB", "PiB"][index];
}

async function request(route, body) {
  const options = {headers: {Authorization: "Bearer " + token}, redirect: "error", cache: "no-store"};
  if (body) {
    options.method = "POST";
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch("/v1/admin/" + route, options);
  if (response.status === 401) {
    token = "";
    document.querySelector("dialog[open]")?.close();
    data = null;
    $("dashboard").hidden = $("session").hidden = true;
    $("login").hidden = false;
    $("token").focus();
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.error || "Server returned HTTP " + response.status);
  }
  if (response.status !== 204) return response.json();
}

async function run(action) {
  document.querySelectorAll("[role=alert]").forEach(alert => alert.hidden = true);
  const controls = document.querySelectorAll("button:not(#exit)");
  controls.forEach(button => button.disabled = true);
  try {
    await action();
  } catch (error) {
    const alert = document.querySelector("dialog[open] [role=alert]") || $("error");
    alert.textContent = error.message;
    alert.hidden = false;
    alert.scrollIntoView({block: "nearest"});
  } finally {
    controls.forEach(button => button.disabled = false);
  }
}

async function refresh() {
  data = await request("overview");
  $("dashboard").hidden = $("session").hidden = false;
  $("login").hidden = true;
  activity();
  render();
}

function activity() {
  const days = Array.from({length: 14}, (_, index) => {
    const date = new Date(Date.parse(data.today) - (13 - index) * 86400000);
    const day = date.toISOString().slice(0, 10);
    const entry = data.days.find(item => item.day === day);
    return {day, label: date.toLocaleDateString("en-GB", {day:"numeric", month:"short", timeZone:"UTC"}),
      requests:0, feeds:0, bytes:0, ...entry};
  });
  const sum = key => days.reduce((total, day) => total + day[key], 0);
  const peak = Math.max(...days.map(day => day.requests), 1);
  const metrics = [["File requests", (sum("requests") - sum("feeds")).toLocaleString()],
                   ["Feed requests", sum("feeds").toLocaleString()], ["Transferred", bytes(sum("bytes"))]];
  $("period").textContent = days[0].label + " – " + days[13].label + " UTC";
  $("metrics").replaceChildren();
  for (const [title, value] of metrics) {
    const item = element("div");
    item.append(element("small", title), element("strong", value));
    $("metrics").append(item);
  }
  $("chart").replaceChildren();
  const detail = day => {
    $("detail").textContent = day.label + " · Files " + (day.requests - day.feeds) +
      " · Feeds " + day.feeds + " · " + bytes(day.bytes);
  };
  const ns = "http://www.w3.org/2000/svg";
  for (const day of days) {
    const button = element("button");
    button.setAttribute("aria-label", day.day + ", " + day.requests + " requests, " + bytes(day.bytes));
    const bar = document.createElementNS(ns, "svg");
    bar.setAttribute("aria-hidden", "true");
    let offset = 0;
    for (const [name, value] of [["download", day.requests - day.feeds], ["feed", day.feeds]]) {
      if (!value) continue;
      const rect = document.createElementNS(ns, "rect");
      const height = Math.max(1, value * 118 / peak);
      offset += height;
      rect.setAttribute("y", 120 - offset);
      rect.setAttribute("height", height);
      rect.setAttribute("width", "100%");
      rect.setAttribute("rx", "3");
      rect.setAttribute("class", name);
      bar.append(rect);
    }
    button.append(bar, day.day.slice(-2));
    button.onmouseenter = button.onfocus = button.onclick = () => detail(day);
    $("chart").append(button);
  }
  if (sum("requests")) detail(days[13]);
  else $("detail").textContent = "No public transfers in the past 14 days.";
}

function action(label, warning, route, payload) {
  const button = element("button", label, warning ? "danger" : "");
  button.onclick = () => {
    if (warning && !confirm(warning)) return;
    run(async () => { await request(route, payload); await refresh(); });
  };
  return button;
}

function release(file) {
  const name = element("a", file.path.split("/").pop());
  if (!file.paused) name.href = file.path;
  const link = element("div");
  link.append(name, element("small", file.path.slice(0, file.path.lastIndexOf("/")) +
    " · " + file.published.slice(0, 16).replace("T", " ") + " UTC"));
  const hash = element("details");
  hash.append(element("summary", "SHA-256"), document.createTextNode(file.sha256));
  link.append(hash);
  const warning = "Pause public access to " + file.path + "? Cached copies may still be served.";
  const state = file.percent == null || file.percent === 100 ? "Live" :
    file.percent === 0 ? "Staged" : file.percent + "%";
  return [link, bytes(file.size), file.requests, bytes(file.bytes), file.paused ? "Paused" : state,
    action(file.paused ? "Resume" : "Pause", !file.paused && warning, "availability",
           {path:file.path, sha256:file.sha256, paused:!file.paused})];
}

function addFlag(name = "", enabled = false) {
  const row = element("div", undefined, "flag");
  const input = element("input");
  input.type = "text";
  input.value = name;
  input.placeholder = "fastSearch";
  input.setAttribute("aria-label", "Flag name");
  input.required = true;
  input.pattern = "[A-Za-z][A-Za-z0-9_]{0,63}";
  const label = element("label");
  const check = element("input");
  check.type = "checkbox";
  check.checked = enabled;
  label.append(check, "On");
  const remove = element("button", "Remove");
  remove.type = "button";
  input.oninput = () => {
    check.setAttribute("aria-label", "Enable " + (input.value || "flag"));
    remove.setAttribute("aria-label", "Remove " + (input.value || "flag"));
  };
  input.oninput();
  remove.onclick = () => { row.remove(); $("addFlag").focus(); };
  row.append(input, label, remove);
  $("flags").append(row);
  return input;
}

function editSettings(item = {appId:"", revision:0, flags:{}, config:{}}) {
  $("settingsApp").value = item.appId;
  $("settingsApp").readOnly = !!item.revision;
  $("flags").replaceChildren();
  for (const [name, value] of Object.entries(item.flags)) addFlag(name, value);
  $("config").value = JSON.stringify(item.config, null, 2);
  $("settingsForm").onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const flags = Object.create(null);
      for (const row of $("flags").children) {
        const [name, check] = row.querySelectorAll("input");
        if (name.value in flags) throw new Error("Each flag needs a unique name.");
        flags[name.value] = check.checked;
      }
      const config = JSON.parse($("config").value);
      await request("config", {appId:$("settingsApp").value, revision:item.revision, flags, config});
      $("settingsDialog").close();
      $("search").value = "";
      await refresh();
    });
  };
  $("settingsDialog").showModal();
}

function editRollout(item, target) {
  $("feedPath").textContent = item.path;
  $("percent").value = item.percent;
  $("threshold").disabled = !data.health;
  $("threshold").value = data.health ? item.threshold : 0;
  $("healthHelp").textContent = data.health ?
    "Use 3–100 with a positive percentage, or 0 to disable. Applying resets the monitor sequence and revision." :
    "Monitoring is off. Set CAPILLARY_HEALTH_TOKEN on the server to enable automatic rollback.";
  $("rolloutForm").onsubmit = event => {
    event.preventDefault();
    const percent = Number($("percent").value), threshold = Number($("threshold").value);
    run(async () => {
      if (threshold && (threshold < 3 || !percent)) throw new Error("Use at least 3 failures and a positive release percentage.");
      if (percent === 100 && !confirm("Serve the new feed to all clients for " + item.path + "?")) return;
      await request("rollout", {...target, action:"set", percent, threshold});
      $("rolloutDialog").close();
      await refresh();
    });
  };
  $("rolloutDialog").showModal();
}

function rollout(item) {
  const {path, sha256, revision, status, percent, threshold} = item;
  const target = {path, sha256, revision};
  const name = element("div", path);
  const controls = element("div", undefined, "buttons");
  const details = element("details");
  details.append(element("summary", "Feed details"));
  for (const [label, value] of [["Publisher SHA-256", sha256], ["Baseline", item.baseline],
    ["Candidate", item.candidate], ["Revision", revision], ["Changed", item.changed]]) {
    if (value != null) details.append(element("div", label + " · " + value));
  }
  name.append(details);
  if (item.paused) name.append(element("small", "Public access paused", "danger"));
  if (!status) {
    return [name, "Immediate", "—", action("Enroll", null, "rollout", {...target, action:"enroll"})];
  }
  if (status === "active") {
    const edit = element("button", "Adjust");
    edit.onclick = () => editRollout(item, target);
    controls.append(edit, action("Roll back", "Restore the previous feed for " + path + "?",
      "rollout", {...target, action:"rollback"}));
  }
  if (!data.usage && (status !== "active" || percent === 100)) {
    controls.append(action("Unenroll", "Disable rollback and publish future updates immediately for " + path + "?",
      "rollout", {...target, action:"remove"}));
  }
  const guard = element("div", threshold ? item.failures + " / " + threshold + " failures" : "Off");
  if (threshold && status === "active") {
    guard.append(element("small", data.health ? "Next signal " + (item.sequence + 1) : "Monitor offline"));
  }
  const states = {ready:"Awaiting update", rolledBack:"Rolled back", autoRolledBack:"Auto-rolled back",
    active:percent ? percent + "%" : "Staged"};
  return [name, states[status], guard, controls];
}

const usd = cents => (cents / 100).toLocaleString("en-US", {style:"currency", currency:"USD"});

function usageRow(item) {
  const names = {bytes:"Public transfer", requests:"Public requests", crashes:"Crash events", builds:"Remote builds"};
  const format = n => item.metric === "bytes" ? bytes(n) : n.toLocaleString();
  const label = element("div", names[item.metric]);
  if (item.included) {
    const bar = element("progress");
    bar.max = item.included;
    bar.value = Math.min(item.used, item.included);
    bar.setAttribute("aria-label", names[item.metric] + " free allowance used");
    label.append(bar);
  }
  return [label, format(item.used), format(item.included), format(item.over),
    usd(item.cents) + " / " + format(item.unit), usd(item.estimateCents)];
}

const views = {
  usage: {
    title:"Usage preview", headers:["Meter", "Used", "Included", "Overage", "Rate", "Estimate"],
    disabled:"Start with --cloud for monthly usage estimates.",
    hint:"UTC calendar month across all apps. Rates apply proportionally above the free allowance. This preview never charges you.",
    row:usageRow
  },
  builds: {
    title:"Remote builds", headers:["App", "Platform", "Version", "Actions run", "Source", "Publisher feed"],
    disabled:"Start with --cloud to register remote builds.",
    empty:"Register a published multibuild receipt from your coordinator with server/register_build.py.",
    hint:"Latest 100 publisher registrations. A match checks the stored feed digest. See Rollouts for public availability.",
    row:item => {
      const app = element("div", item.app);
      app.append(element("small", item.channel + " · " + item.registered.slice(0, 10) + " UTC"));
      const source = element("details");
      source.append(element("summary", item.sourceCommit.slice(0, 10)), document.createTextNode(item.sourceCommit));
      const feed = element("details");
      feed.append(element("summary", item.currentFeed ? "Matches" : "Replaced"), element("div", item.feed),
        element("div", item.sha256));
      return [app, item.platform, item.version, "#" + item.workflowRun, source, feed];
    }
  },
  diagnostics: {
    title:"Crash diagnostics", headers:["App", "Cause", "Version", "Prior 7d", "Last 7d", "30d total", "Last seen"],
    empty:"No crash summaries received in the past 30 days.",
    disabled:"Crash collection is off. Start with --crashes to accept opt-in summaries.",
    hint:"Top 100 issues by recent reports. Dates refer to receipt in UTC. The last seven days include today. Duplicate events count again.",
    row:item => {
      const app = element("div", item.app);
      app.append(element("small", item.platform));
      return [app, item.cause, item.version || "Unknown", item.previous, item.recent, item.reports, item.lastSeen];
    }
  },
  files: {
    title:"Published files", headers:["File", "Size", "Requests", "Transferred", "Access", ""],
    empty:"Publish with the custom provider to " + location.origin + "/releases/ink to see files here.",
    hint:"Counts include public full and range responses by path over 14 days. Publisher verification, HEAD and 304 responses are excluded.",
    row:release
  },
  rollouts: {
    title:"Update feeds", headers:["Feed", "Rollout", "Health", ""],
    empty:"Publish a baseline XML or App Installer feed to enroll it.",
    disabled:"Start the server with --rollouts to manage feeds. Existing percentages remain in effect.",
    hint:"Enroll before publishing. Each new feed starts at 0%. Standard updaters receive it at 100%. Rollback restores the previous feed for future checks.",
    row:rollout
  },
  settings: {
    title:"Flags and remote configuration", headers:["App", "Revision", "Flags on", "Settings", ""],
    empty:"Configure an app to publish flags and settings.",
    disabled:"Start the server with --config to publish app settings.",
    hint:"Anyone can read these values. Apps choose when to fetch and apply them.",
    row:item => {
      const edit = element("button", "Edit");
      edit.onclick = () => editSettings(item);
      const flags = Object.values(item.flags);
      return [item.appId, item.revision, flags.filter(Boolean).length + " / " + flags.length,
        Object.keys(item.config).length, edit];
    }
  },
  adoption: {
    title:"Update adoption", headers:["App", "Platform", "Channel", "Version", "Last report", "Reports"],
    empty:"No version reports in the past 30 days.",
    disabled:"Start the server with --adoption to accept opt-in version reports.",
    hint:"Top 500 groups by report count over 30 UTC days. Repeat submissions count again. These totals cannot identify unique installations.",
    row:item => [item.app, item.platform, item.channel, item.version, item.latest, item.reports]
  },
  crashes: {
    title:"Crash summaries", headers:["App", "Platform", "Version", "Event date", "Cause", "Reports"],
    empty:"No crash summaries received in the past 30 days.",
    disabled:"Crash collection is off. Start the server with --crashes to accept summaries.",
    hint:"Up to 100 groups by event date, received in the past 30 days. Repeat submissions count again.",
    row:item => [item.app, item.platform, item.version || "—", item.day, item.cause, item.reports]
  },
  licenses: {
    title:"Device licenses", headers:["App", "License", "Issued", "Devices", "Status", ""],
    empty:"Issue a license to allow activations for an app.",
    disabled:"Licensing is off. Start the server with --licensing to manage devices.",
    hint:"Each installation occupies one seat until deactivation. Revoking a license permanently disables all its seats.",
    row:item => [item.app, "#" + item.id, item.created, item.used + " / " + item.seats,
      item.revoked ? "Revoked" : "Valid", item.revoked ? "" :
      action("Revoke", "Permanently revoke license #" + item.id + " for " + item.app + "?", "revoke", {id:item.id})]
  }
};

function render() {
  const view = views[tab], items = tab === "usage" ? data.usage?.items : data[tab];
  const query = $("search").value.trim().toLowerCase();
  $("diagnosticMode").hidden = !items || !["diagnostics", "crashes"].includes(tab);
  document.querySelectorAll("[data-view]").forEach(button =>
    button.setAttribute("aria-pressed", String(button.dataset.view === tab)));
  $("newSettings").hidden = tab !== "settings" || !items;
  $("issue").hidden = tab !== "licenses" || !items;
  $("search").hidden = !items || !items.length || tab === "usage";
  $("search").placeholder = tab === "diagnostics" ? "Filter issues" : "Filter " + tab;
  $("title").textContent = view.title;
  $("hint").textContent = items ? view.hint : "";
  if (tab === "usage" && data.usage) {
    $("title").textContent = data.usage.month + " · " + usd(data.usage.estimateCents) + " estimated";
  }
  if (tab === "rollouts" && data.usage) {
    $("hint").textContent = "Cloud enrolls feeds automatically. The first publication is live. Each replacement starts at 0%.";
  }
  const rows = items?.filter(item => Object.values(item).some(value => String(value).toLowerCase().includes(query)));
  if (!rows?.length) {
    const message = !items ? view.disabled : query ? "No matches. Try a different filter." : view.empty;
    $("result").replaceChildren(element("p", message));
    return;
  }
  const table = element("table");
  table.setAttribute("aria-labelledby", "title");
  const head = table.createTHead().insertRow();
  for (const label of view.headers) head.append(element("th", label || "Actions"));
  const body = table.createTBody();
  for (const item of rows) {
    const row = body.insertRow();
    view.row(item).forEach((value, index) => {
      const cell = row.insertCell();
      cell.dataset.label = view.headers[index];
      cell.append(value);
    });
  }
  $("result").replaceChildren(table);
}

document.querySelectorAll("[data-view]").forEach(button => {
  button.onclick = () => {
    tab = button.dataset.view;
    $("search").value = "";
    render();
  };
});
document.querySelectorAll("[data-tab]").forEach(button => {
  button.onclick = () => {
    document.querySelector("[aria-current]").removeAttribute("aria-current");
    button.setAttribute("aria-current", "page");
    tab = button.dataset.tab;
    $("search").value = "";
    render();
  };
});
$("newSettings").onclick = () => editSettings();
$("addFlag").onclick = () => addFlag().focus();
document.querySelectorAll("[data-cancel]").forEach(button => {
  const dialog = button.closest("dialog");
  button.onclick = () => dialog.close();
  dialog.onclose = () => dialog.querySelector("[role=alert]").hidden = true;
});
$("login").onsubmit = event => {
  event.preventDefault();
  token = $("token").value;
  $("token").value = "";
  run(refresh);
};
$("issue").onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const result = await request("issue", {appId:$("app").value, seats:Number($("seats").value)});
    $("issued").value = result.key;
    $("keyTitle").textContent = "License #" + result.id;
    $("key").showModal();
    $("issued").select();
    await refresh();
  });
};
$("close").onclick = () => $("key").close();
$("key").onclose = () => { $("issued").value = ""; };
$("search").oninput = render;
$("reload").onclick = () => run(refresh);
$("exit").onclick = () => location.reload();
window.addEventListener("pagehide", () => {
  token = "";
  $("issued").value = "";
});
window.addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});
