"use strict";

const menu = document.querySelector("#menu");
const guides = document.querySelector("#guides");
const chapters = Array.from(document.querySelectorAll("main > .guide"));
const outlines = document.querySelectorAll("aside > [data-guide]");
const book = chapters.length > 1;
let here = guides.querySelector('[aria-current="page"]');
let contents = [];
const search = document.querySelector("#search");
const dialog = document.querySelector("dialog");
const query = dialog.querySelector("input");
const statusLine = dialog.querySelector('[role="status"]');
const results = document.querySelector("#results");

function revealGuide() {
  if (here.offsetTop < guides.scrollTop || here.offsetTop + here.clientHeight > guides.scrollTop + guides.clientHeight) {
    guides.scrollTop = here.offsetTop - guides.clientHeight / 2;
  }
}

function toggleGuides(open) {
  guides.classList.toggle("open", open);
  document.querySelector("main").inert = open;
  menu.setAttribute("aria-label", open ? "Close guides" : "Browse guides");
  menu.setAttribute("aria-expanded", String(open));
  if (open) {
    revealGuide();
    here.focus({ preventScroll: true });
  }
}

menu.addEventListener("click", () => toggleGuides(!guides.classList.contains("open")));
guides.addEventListener("click", event => {
  if (event.target.closest("a")) toggleGuides(false);
});
matchMedia("(max-width: 800px)").addEventListener("change", () => toggleGuides(false));

function destination(hash) {
  try { return document.getElementById(decodeURIComponent(hash.slice(1))); }
  catch { return null; }
}

function navigate(hash) {
  const target = destination(hash);
  const active = target?.closest(".guide") || chapters[0];
  if (book) {
    for (const chapter of chapters) chapter.hidden = chapter !== active;
    for (const outline of outlines) outline.hidden = outline.dataset.guide !== active.id;
    here.removeAttribute("aria-current");
    here = guides.querySelector('a[href="#' + active.id + '"]');
    here.setAttribute("aria-current", "page");
    document.title = active.querySelector("h1").textContent + " · Capillary documentation";
    document.querySelector("aside").scrollTop = 0;
    // Native fragment scrolling may have run while this chapter was hidden.
    if (target && target !== active) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }
  revealGuide();
  contents = Array.from(document.querySelectorAll("aside > :not([hidden]) nav a"), link => ({
    link, section: destination(link.getAttribute("href"))
  }));
  currentSection();
}

function currentSection() {
  const threshold = document.querySelector("header").offsetHeight + 30;
  let active;
  for (const { link, section } of contents) {
    if (section.getBoundingClientRect().top < threshold) active = link;
  }
  for (const { link } of contents) {
    if (link === active) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}
document.documentElement.classList.add("enhanced");
navigate(location.hash);
if (book) {
  addEventListener("hashchange", () => {
    if (location.hash !== "#content") navigate(location.hash);
  });
  // Sandboxed previews can resolve fragments against the parent document
  // or reject navigation back to their own blob URL.
  if (["about:", "data:", "blob:"].includes(location.protocol)) {
    document.addEventListener("click", event => {
      const link = event.target.closest('a[href^="#"]');
      if (!link) return;
      event.preventDefault();
      const hash = link.getAttribute("href");
      if (hash === "#content") {
        document.querySelector("main").focus();
        window.scrollTo(0, 0);
      } else navigate(hash);
    });
  }
}
addEventListener("scroll", currentSection, { passive: true });

for (const button of document.querySelectorAll(".snippet button")) {
  const code = button.closest(".snippet").querySelector("code");
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = "Selected";
    }
    setTimeout(() => { button.textContent = "Copy"; }, 1800);
  });
}

// Index the standalone file in place. Individual HTML pages share search.js.
function chapterRows(chapter) {
  const title = chapter.querySelector("h1").textContent;
  const rows = [];
  for (const block of chapter.querySelector("article").children) {
    if (/^H[1-6]$/.test(block.tagName)) {
      rows.push(["#" + (rows.length ? block.id : chapter.id), title, block.textContent, chapter.dataset.label, ""]);
    } else {
      const cells = block.querySelectorAll("th, td, li");
      const text = cells.length ? Array.from(cells, cell => cell.textContent).join(" ")
        : (block.querySelector("pre") || block).textContent;
      rows[rows.length - 1][4] += text.replace(/\s+/g, " ") + " ";
    }
  }
  return rows;
}
const rows = typeof pages === "undefined" ? chapters.flatMap(chapterRows) : pages;
const index = rows.map(([href, title, heading, label, text]) => ({
  href, heading, label, text, root: !href.includes("#") || href.startsWith("#guide-"),
  topic: heading.toLowerCase(),
  guide: (title + " " + label).toLowerCase(),
  body: text.toLowerCase()
}));

function find(term) {
  if (!term) return index.filter(page => page.root).slice(0, 8);
  const words = term.split(/\s+/);
  const matches = [];
  for (const page of index) {
    let score = page.topic === term ? 90 : page.topic.includes(term) ? 45 : page.body.includes(term) ? 9 : 0;
    for (const word of words) {
      if (page.topic.includes(word)) score += 14;
      else if (page.guide.includes(word)) score += 6;
      else if (page.body.includes(word)) score += 1;
      else { score = 0; break; }
    }
    if (score) matches.push({ page, score });
  }
  return matches.sort((a, b) => b.score - a.score).map(match => match.page);
}

function showResults() {
  const term = query.value.trim().toLowerCase();
  const matches = find(term);
  statusLine.textContent = !term ? "Browse guides" : !matches.length ? "No matches. Try a shorter query."
    : matches.length + (matches.length === 1 ? " match" : " matches");
  results.replaceChildren();
  for (const page of matches) {
    const link = document.createElement("a");
    link.href = page.href;
    const title = document.createElement("strong");
    title.textContent = page.heading;
    const sample = document.createElement("small");
    if (!page.root) sample.append(page.label + " · ");
    const at = page.body.indexOf(term);
    if (term && at >= 0) {
      const mark = document.createElement("mark");
      mark.textContent = page.text.slice(at, at + term.length);
      sample.append(at > 42 ? "…" : "", page.text.slice(Math.max(0, at - 42), at),
        mark, page.text.slice(at + term.length, at + term.length + 60), at + term.length + 60 < page.text.length ? "…" : "");
    } else {
      sample.append(page.text.slice(0, 110), page.text.length > 110 ? "…" : "");
    }
    link.append(title, sample);
    link.addEventListener("click", () => dialog.close());
    results.append(link);
  }
  results.scrollTop = 0;
  results.firstElementChild?.setAttribute("aria-current", "true");
}

function openSearch() {
  toggleGuides(false);
  dialog.showModal();
  query.focus();
  query.select();
  showResults();
}
search.addEventListener("click", openSearch);
document.querySelector("#close").addEventListener("click", () => dialog.close());
query.addEventListener("input", showResults);
query.addEventListener("keydown", event => {
  const active = results.querySelector("[aria-current]");
  if (!active || event.isComposing) return;
  if (event.key === "Enter") active.click();
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const next = event.key === "ArrowDown" ? active.nextElementSibling || results.firstElementChild
    : active.previousElementSibling || results.lastElementChild;
  active.removeAttribute("aria-current");
  next.setAttribute("aria-current", "true");
  next.scrollIntoView({ block: "nearest" });
});
document.addEventListener("keydown", event => {
  if (dialog.open || event.isComposing) return;
  if (event.key === "/" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")) {
    event.preventDefault();
    openSearch();
  } else if (event.key === "Escape" && guides.classList.contains("open")) {
    toggleGuides(false);
    menu.focus();
  }
});
