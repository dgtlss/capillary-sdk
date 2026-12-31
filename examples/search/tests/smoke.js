const $ = selector => document.querySelector(selector);
const check = (ok, why) => { if (!ok) throw new Error(why); };
async function until(test, why) {
  for (let i = 0; i < 150; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(why + " " + $('[role="alert"]').textContent);
}

await until(() => $("mark"), "Missing initial matches");
check($("li h2").textContent === "Tide pools", "Title was not boosted");
check(!$("#save").hidden, "No isolated snapshot directory");
const index = capillary.search("documents");
const count = await index.update([
  {id: "n", title: "Résumé", text: "Customer <b>invoices</b>"},
  {id: "m", text: "Customer receipts"},
], {batchSize: 1});
check(count === 7, "Missing documents");
const hits = await index.query("custmoer invoices", {fuzzy: true});
check(hits.length === 1 && hits[0].id === "n" && hits[0].score > 0, "Fuzzy intersection failed");
check((await index.query("custmoer")).length === 0, "Fuzzy matching enabled by default");
const query = $("#query");
query.value = "invoices";
query.dispatchEvent(new Event("input"));
await until(() => $("mark")?.textContent === "invoices", "Missing highlight");
check(!$("li b") && $("li p").textContent.includes("<b>"), "Unsafe snippet");
await capillary.invoke("documents.save");
check(await index.index([{id: "n", text: "Tea"}]) === 7, "Replacement added a row");
check((await index.query("invoices")).length === 0, "Stale postings");
check(await index.remove("n") && !await index.remove("n"), "Removal failed");
await capillary.invoke("documents.reload");
check((await index.query("RÉSUMÉ"))[0]?.id === "n", "Snapshot reload failed");
$("#add").click();
$("#title").value = "Waterfall";
$("#note").value = "Visit after rain";
$("form").requestSubmit();
await until(() => $("li h2")?.textContent === "Waterfall", "Note form");
$("li button").click();
await until(() => !$("li"), "Remove button");
for (const [name, data, code] of [
  ["other.query", {text: "test"}, "forbidden"],
  ["documents.index", [{id: "", text: "bad"}], "invalid_argument"],
  ["documents.query", {text: "test", limit: 101}, "invalid_argument"],
]) {
  const error = await capillary.invoke(name, data).then(() => null, error => error);
  check(error?.code === code, "Expected " + code + " for " + name);
}
return {count, fuzzy: true, highlight: true, incremental: true, persisted: true};
