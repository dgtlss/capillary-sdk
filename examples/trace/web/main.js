"use strict";

const $ = selector => document.querySelector(selector);
const { invoke } = capillary;
const main = $("main");
const query = $("#query");
const position = $("#position");
const bytes = new TextEncoder();
const number = n => n.toLocaleString("en-US");
const bottom = () => main.scrollHeight - main.clientHeight - main.scrollTop < 2;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

let page, match, selected;
let following = false;
let generation = 0;
let scanning = false;
let busy = false;

function size(n) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return n.toFixed(i && n < 100 ? 1 : 0) + " " + units[i];
}

function showStatus(message = "") {
  $("#status").textContent = message;
  $("#hint").hidden = !!message || !page?.demo;
}

function problem(message, retry = false) {
  $("#retry").hidden = !retry;
  $("#notice span").textContent = message;
  $("#notice").hidden = false;
}

function setFollowing(value) {
  following = value;
  $("#follow").setAttribute("aria-pressed", String(value));
  $("#follow span").textContent = value ? "Following" : "Follow";
}

function cancel() {
  generation++;
  busy = scanning = false;
  $("#cancel").hidden = true;
  showStatus();
}

// Each action owns one generation. A slow disk reply must never replace a
// newer document, match or navigation request.
async function run(action, live = false) {
  cancel();
  const token = generation;
  if (!live) setFollowing(false);
  busy = true;
  try {
    await action(token);
  } catch (error) {
    if (token === generation) problem(error.message, error.code !== "open");
  } finally {
    if (token === generation) {
      busy = scanning = false;
      $("#cancel").hidden = true;
    }
  }
}

function span(className, text) {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
}

// Only style a recognizable prefix. Every character stays selectable and
// file data never becomes markup.
const prefix = /^((?:(?:\d{4}-\d\d-\d\d[T ])?\d\d:\d\d:\d\d(?:[.,]\d+)?Z?\s+)?)((\[?(?:INFO|WARN(?:ING)?|ERROR|FATAL|DEBUG|TRACE|CRITICAL)\b\]?)\s*)([\w.-]+\s{2,})?/i;
function row(entry, nextOffset, hit) {
  const line = document.createElement("div");
  const log = span("log", "");
  const parts = prefix.exec(entry.text);
  const level = parts?.[3].replace(/[\[\]]/g, "").toUpperCase();
  const severity = ["ERROR", "FATAL", "CRITICAL"].includes(level) ? "error" :
    level?.startsWith("WARN") ? "warning" : level === "INFO" ? "info" : "debug";
  line.className = "row " + severity;
  const offset = span("offset", String(entry.offset));
  offset.title = "Byte offset " + number(entry.offset);
  line.append(offset, log);
  if (hit && entry.offset <= hit.at && hit.at < nextOffset) {
    const start = page.column;
    const mark = document.createElement("mark");
    mark.className = "active";
    mark.textContent = entry.text.slice(start, start + hit.text.length);
    log.append(entry.text.slice(0, start), mark, entry.text.slice(start + hit.text.length));
    line.classList.add("current");
  } else if (parts) {
    log.append(span("time", parts[1]), span("level", parts[2]), span("service", parts[4] || ""),
      entry.text.slice(parts[0].length));
  } else {
    log.textContent = entry.text;
  }
  return line;
}

function select(line) {
  selected?.classList.remove("current");
  selected = line;
  line?.classList.add("current");
  if (line) (line.querySelector("mark") || line).scrollIntoView({ block: "center", inline: "nearest" });
}

function jumpSeverity(type) {
  if (!page) return;
  const lines = [...document.querySelectorAll(".row." + type)];
  if (!lines.length) return;
  cancel();
  setFollowing(false);
  const next = (lines.indexOf(selected) + 1) % lines.length;
  select(lines[next]);
  showStatus((type === "error" ? "Error " : "Warning ") + (next + 1) + " of " + lines.length);
}

function render(mode, at, hit) {
  $("#notice").hidden = true;
  showStatus();
  $("#name").textContent = page.name;
  $("#name").title = page.name;
  $("#size").textContent = (page.demo ? "Sample · " : "") + size(page.size);
  $("#count").textContent = page.rows.length + (page.rows.length === 1 ? " row" : " rows");
  $("#range").textContent = number(page.first) + "–" + number(page.last) + " of " + number(page.size) + " B";
  const anchor = mode === "around" ? at : mode === "after" ? page.first : page.last;
  position.value = page.size ? Math.round(1000 * anchor / page.size) : 0;
  position.setAttribute("aria-valuetext", $("#range").textContent);
  position.disabled = !page.size;
  $("#before").disabled = !page.first;
  $("#after").disabled = page.last >= page.size;
  $("#empty").hidden = !!page.rows.length;
  const rows = $("#rows");
  rows.style.setProperty("--digits", String(Math.max(4, String(page.size).length)));
  rows.replaceChildren(...page.rows.map((entry, i) => row(entry, page.rows[i + 1]?.offset ?? page.last, hit)));
  for (const type of ["error", "warning"]) {
    const count = rows.querySelectorAll("." + type).length;
    $("#" + type + "s span").textContent = count + " " + type + (count === 1 ? "" : "s");
    $("#" + type + "s").disabled = !count;
  }
  selected = null;
  if (mode === "around") {
    const index = page.rows.findLastIndex(entry => entry.offset <= at);
    select(rows.children[index]);
  } else {
    main.scrollTop = mode === "tail" || mode === "before" ? main.scrollHeight : 0;
  }
  document.body.dataset.loaded = "true";
}

async function load(token, mode, at = 0, hit = null) {
  const result = await invoke("trace.window", { mode, at });
  if (token !== generation) return;
  if (hit) {
    const line = result.rows.findLast(entry => entry.offset <= hit.at);
    if (!line?.text.startsWith(hit.text, result.column)) throw Error("The log changed during search. Try again.");
  }
  match = hit;
  page = result;
  render(mode, at, hit);
}

function navigate(mode, at) {
  return run(token => load(token, mode, at));
}

function openLog(sample = false) {
  query.value = "";
  main.scrollLeft = 0;
  page = match = null;
  return run(async token => {
    if (sample) await invoke("trace.demo");
    await load(token, "tail");
  });
}

function find(reverse = false) {
  if (!page || !query.value) { query.focus(); return; }
  const text = query.value;
  if (bytes.encode(text).length > 512) { showStatus("Limit is 512 UTF-8 bytes"); return; }
  run(async token => {
    scanning = true;
    const { size } = await invoke("trace.poll");
    if (token !== generation) return;
    $("#cancel").hidden = false;
    const resume = match?.text === text && match.at < size;
    const pivot = resume ? match.at + (reverse ? 0 : 1) : reverse ? size : 0;
    const ranges = reverse ? [[0, pivot], [pivot, size]] : [[pivot, size], [0, pivot]];
    let scanned = 0;
    for (const bounds of ranges) {
      let [first, last] = bounds;
      while (first < last) {
        showStatus("Searching " + Math.floor(100 * scanned / size) + "%");
        const progress = await invoke("trace.search", { query: text, reverse, first, last });
        if (token !== generation) return;
        if (progress.found) {
          await load(token, "around", progress.at, { at: progress.at, text });
          if (token === generation) showStatus((bounds === ranges[1] ? "Wrapped · " : "") + "Byte " + number(progress.at));
          return;
        }
        scanned += reverse ? last - progress.next : progress.next - first;
        if (progress.done) break;
        if (reverse) last = progress.next;
        else first = progress.next;
      }
    }
    showStatus("No matches");
  });
}

function follow() {
  if (!page) return;
  cancel();
  setFollowing(!following);
  if (following) run(token => load(token, "tail"), true);
}

// One poll in flight. Reopen by trusted name for rotation and retry if the
// writer temporarily removes the file between rename and create.
async function watch() {
  for (;;) {
    await pause(650);
    if (!following || busy || !page) continue;
    await run(async token => {
      if (page.demo) {
        await invoke("trace.tick");
        if (token === generation) await load(token, "tail");
        return;
      }
      const meta = await invoke("trace.poll");
      if (token !== generation) return;
      if (meta.stamp !== page.stamp) await load(token, "tail");
      else $("#notice").hidden = true;
    }, true);
  }
}

$("#search").onsubmit = event => { event.preventDefault(); find(); };
$("#previous").onclick = () => find(true);
$("#cancel").onclick = () => { cancel(); query.focus(); };
query.oninput = () => {
  if (scanning) cancel();
  showStatus();
  if (match) {
    match = null;
    select(null);
    const mark = $("mark");
    if (mark) mark.replaceWith(mark.textContent);
  }
};
query.onkeydown = event => {
  if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); find(true); }
};
$("#follow").onclick = follow;
$("#wrap").onclick = () => {
  $("#wrap").setAttribute("aria-pressed", String(main.classList.toggle("wrap")));
  if (following) main.scrollTop = main.scrollHeight;
  else if (selected) select(selected);
};
$("#errors").onclick = () => jumpSeverity("error");
$("#warnings").onclick = () => jumpSeverity("warning");
$("#dismiss").onclick = () => { $("#notice").hidden = true; };
$("#retry").onclick = () => navigate("tail");
$("#demo").onclick = () => openLog(true);
$("#start").onclick = () => navigate("after", 0);
$("#end").onclick = () => navigate("tail");
$("#before").onclick = () => page && navigate("before", page.first);
$("#after").onclick = () => page && navigate("after", page.last);
position.onchange = () => {
  if (!page) return;
  const value = position.valueAsNumber;
  if (value === 0 || value === 1000) navigate(value ? "tail" : "after", 0);
  else navigate("around", Math.floor(page.size * (value / 1000)));
};
main.onscroll = () => { if (following && !busy && !bottom()) setFollowing(false); };
let lastPage = 0;
main.addEventListener("wheel", event => {
  if (!page || busy || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  const up = event.deltaY < 0;
  if (up && following) setFollowing(false);
  const edge = up ? main.scrollTop <= 0 && page.first : bottom() && page.last < page.size;
  if (edge && performance.now() - lastPage > 220) {
    lastPage = performance.now();
    $(up ? "#before" : "#after").click();
  }
}, { passive: true });
main.onkeydown = event => {
  if (!page) return;
  const key = event.key;
  if (key === "Home" || key === "End") {
    event.preventDefault();
    navigate(key === "Home" ? "after" : "tail", 0);
  } else if (key === "PageUp" && main.scrollTop <= 0 && page.first) {
    event.preventDefault();
    $("#before").click();
  } else if (key === "PageDown" && bottom() && page.last < page.size) {
    event.preventDefault();
    $("#after").click();
  }
};
function command(action) {
  if (action === "find") { query.focus(); query.select(); }
  else if (action === "demo") openLog(true);
  else if (["previous", "next", "follow", "wrap"].includes(action)) $("#" + action).click();
}
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && scanning) { event.preventDefault(); cancel(); query.focus(); }
  if (!event.metaKey && !event.ctrlKey) return;
  const key = event.key.toLowerCase();
  const action = { f: "find", g: event.shiftKey ? "previous" : "next", l: "follow", r: event.shiftKey && "wrap" }[key];
  if (action) { event.preventDefault(); command(action); }
});
$("#hint").textContent = {
  macos: "Drop a log or choose File → Import Files…",
  windows: "Drop a log to open",
}[capillary.app.platform] || "Open a log with --log";
capillary.on("menu", command);
capillary.on("opened", () => openLog());
capillary.on("problem", message => { cancel(); setFollowing(false); problem(message); });
openLog();
watch();
