const $ = selector => document.querySelector(selector);
const index = capillary.search("documents");
const query = $("#query");
let revision = 0;

function problem(error) {
  $('[role="alert"]').textContent = error.message;
}

function result(hit) {
  const item = document.createElement("li");
  const title = document.createElement("h2");
  title.textContent = hit.title;
  const snippet = document.createElement("p");
  for (const part of hit.highlights) {
    const node = document.createElement(part.match ? "mark" : "span");
    node.textContent = part.text;
    snippet.append(node);
  }
  const remove = document.createElement("button");
  remove.textContent = "Remove";
  remove.setAttribute("aria-label", "Remove " + hit.title);
  remove.onclick = async () => {
    try {
      await index.remove(hit.id);
      await refresh();
      query.focus();
    } catch (error) { problem(error); }
  };
  item.append(remove, title, snippet);
  return item;
}

async function refresh() {
  const current = ++revision;
  try {
    const hits = await index.query(query.value, {fuzzy: $("#fuzzy").checked});
    const info = await capillary.invoke("documents.info");
    if (current !== revision) return;
    $('[role="alert"]').textContent = info.warning;
    $("#save").hidden = $("#reload").hidden = !info.persistent;
    $("#storage").textContent = info.persistent ? "Manual save" : "In memory";
    $("#count").textContent = (hits.length === 20 ? "Top 20" : hits.length) +
      " shown · " + info.count + " indexed";
    $("ol").replaceChildren(...hits.map(result));
    if (!hits.length) $("ol").textContent = query.value.trim() ? "No matching notes." : "Enter a search term.";
  } catch (error) {
    if (current === revision) problem(error);
  }
}

query.oninput = $("#fuzzy").onchange = refresh;
$("#add").onclick = () => $("dialog").showModal();
$("#cancel").onclick = () => $("dialog").close();
$("form").onsubmit = async event => {
  event.preventDefault();
  const title = $("#title").value.trim();
  if (!title || !/[\p{L}\p{N}]/u.test(title)) return $("#title").focus();
  try {
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    await index.index([{id, title, text: $("#note").value}]);
    $("dialog").close();
    $("form").reset();
    query.value = title.match(/[\p{L}\p{N}]+/u)[0];
    query.focus();
    await refresh();
  } catch (error) { problem(error); }
};
$("#save").onclick = async () => {
  try {
    await capillary.invoke("documents.save");
    $("#storage").textContent = "Index saved";
  } catch (error) { problem(error); }
};
$("#reload").onclick = async () => {
  try {
    await capillary.invoke("documents.reload");
    await refresh();
  } catch (error) { problem(error); }
};
refresh();
