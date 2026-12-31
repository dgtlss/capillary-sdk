// Opt in with --script examples/ledger/tests/scale.js --timeout 120.
const $ = selector => document.querySelector(selector);
const check = (value, message) => { if (!value) throw Error(message); };
// Wait for DOM changes rather than polling. Webviews can throttle timers
// when the smoke window is behind another app.
function wait(test) {
  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(checkState);
    function checkState() {
      const error = $("#explorer-error")?.textContent;
      if (!error && !test()) return;
      observer.disconnect();
      if (error) reject(Error(error));
      else resolve();
    }
    observer.observe(document.body, { subtree: true, attributes: true, childList: true });
    checkState();
  });
}
const idle = () => wait(() => $("#explorer").getAttribute("aria-busy") === "false");
const change = async (name, value) => {
  $(name).value = value;
  $(name).dispatchEvent(new Event("change"));
  await idle();
};
await wait(() => document.body.dataset.loaded);
$("#explore").click();
await idle();
const results = [];
for (const [rows, net, matches, income] of [
  [1000000, "£57,920,937.32", 231674, "£174,448,127.64"],
  [10000000, "£579,215,504.72", 2316741, "£1,744,557,600.60"],
]) {
  const start = performance.now();
  await change("#source", String(rows));
  const generatedMs = performance.now() - start;
  check($("#balance").textContent === net && $("#matches").textContent === rows.toLocaleString("en-GB"), "Wrong generated book");
  check($("#viewport tbody").rows.length === 100, "Expected one page in the DOM");
  await change("#page", String(rows / 100));
  check($("#next").disabled && $("#viewport tbody tr:last-child").getAttribute("aria-rowindex") === String(rows + 1), "Wrong final page");
  check($("#viewport tbody tr:last-child td").textContent === "2026-01-01", "Query ignored the offset");
  await change("#flow", "income");
  const filterStart = performance.now();
  await change("#status", "completed");
  const filterMs = performance.now() - filterStart;
  check($("#balance").textContent === income && $("#matches").textContent === matches.toLocaleString("en-GB"), "Incorrect filtered summary");
  const sort = $('[data-sort="amount"]');
  const sortStart = performance.now();
  sort.click();
  await idle();
  const sortMs = performance.now() - sortStart;
  check(sort.parentNode.getAttribute("aria-sort") === "ascending", "Missing sort indicator");
  const value = cell => Number(cell.textContent.replace(/[^0-9.]/g, ""));
  const first = value($("#viewport tbody tr:first-child td:last-child"));
  sort.click();
  await idle();
  const top = value($("#viewport tbody tr:first-child td:last-child"));
  check(first < top, "Amount sort did not reverse");
  const last = value($("#viewport tbody tr:last-child td:last-child"));
  const pageStart = performance.now();
  $("#next").click();
  await idle();
  const nextPageMs = performance.now() - pageStart;
  check($("#page").value === "2" && $("#balance").textContent === income, "Paging changed aggregate");
  check(value($("#viewport tbody tr:first-child td:last-child")) <= last, "Pages sorted independently");
  await change("#page", $("#page").max);
  check($("#viewport tbody").rows.length === matches % 100, "Wrong filtered final page");
  check([...$("#viewport tbody").rows].every(row => row.dataset.status === "completed" && row.querySelector(".positive")), "Wrong filtered entries");
  results.push({ rows, matches, generatedMs, filterMs, sortMs, nextPageMs });
}
$("#done").click();
await wait(() => !$("#explorer").open && !$("#viewport tbody").rows.length);
check($("#count").textContent === "26 transactions", "Explorer changed the sample");
return results;
