function ledgerExplorer(money) {
  "use strict";
  const modal = document.querySelector("#explorer");
  const $ = selector => modal.querySelector(selector);
  const format = new Intl.NumberFormat("en-GB").format;
  const heads = modal.querySelectorAll("[data-sort]");
  const limit = 100;
  let source, sort, direction, offset, debounce;
  let generation = 0, revision = 0;

  function render({ rows, sum, total }, start) {
    offset = start;
    $("#balance").textContent = money.format(sum / 100);
    $("#matches").textContent = format(total);
    $("#average").textContent = total ? money.format(sum / total / 100) : "—";
    $("#range").textContent = total ? format(start + 1) + "–" + format(start + rows.length) + " of " + format(total) : "No matches";
    $("#previous").disabled = !start;
    $("#next").disabled = start + rows.length >= total;
    $("#page").disabled = !total;
    $("#page").value = start / limit + 1;
    $("#page").max = Math.max(1, Math.ceil(total / limit));
    $("#pages").textContent = "of " + format(Number($("#page").max));
    for (const head of heads) {
      if (head.dataset.sort === sort) head.parentNode.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
      else head.parentNode.removeAttribute("aria-sort");
    }
    $("table").setAttribute("aria-rowcount", total + 1);
    $("tbody").replaceChildren(...rows.map((row, i) => {
      const tr = document.createElement("tr");
      tr.setAttribute("aria-rowindex", start + i + 2);
      tr.dataset.status = row.status;
      tr.insertCell().textContent = row.date || "—";
      tr.insertCell().textContent = row.memo;
      tr.insertCell().textContent = row.status;
      const amount = tr.insertCell();
      amount.className = row.amount > 0 ? "positive" : "negative";
      amount.textContent = (row.amount > 0 ? "+" : "") + money.format(row.amount / 100);
      return tr;
    }));
    $("#no-results").hidden = total > 0;
    $("#viewport").scrollTop = 0;
  }

  function busy(message) {
    modal.setAttribute("aria-busy", String(!!message));
    if (message) {
      $("#range").textContent = message;
      $("#explorer-error").textContent = "";
    }
  }

  async function query(start = 0) {
    // A pending search always starts a new result set on page one.
    if (debounce) start = 0;
    clearTimeout(debounce);
    debounce = null;
    const version = ++revision;
    const filter = {};
    if ($("#memo").value.trim()) filter.memo = { contains: $("#memo").value.trim() };
    if ($("#status").value) filter.status = $("#status").value;
    if ($("#flow").value) filter.amount = $("#flow").value === "income" ? { greaterThan: 0 } : { lessThan: 0 };
    busy("Updating transactions…");
    try {
      const result = await capillary.dataset("transactions").query({
        filter, ...(sort && { sort, direction }), offset: start, limit, sum: "amount",
      });
      if (version === revision) render(result, start);
    } catch (error) {
      if (version !== revision) return;
      render({ total: 0, rows: [], sum: 0 }, 0);
      $("#explorer-error").textContent = error.message;
    } finally {
      if (version === revision) busy("");
    }
  }

  function clearFilters() {
    $("#memo").value = $("#status").value = $("#flow").value = "";
    query();
  }

  // Source replacements are atomic in Blood. A cancelled or invalid import
  // leaves the previous table, current page and filters intact.
  async function replace(importFile) {
    const session = generation;
    const selector = $("#source");
    const previous = $("#range").textContent;
    const refresh = debounce || modal.getAttribute("aria-busy") === "true";
    clearTimeout(debounce);
    debounce = null;
    revision++;
    let replaced = false;
    const value = selector.value;
    const previousFocus = document.activeElement;
    selector.disabled = $("#import").disabled = true;
    $("#criteria").inert = $("#viewport").inert = $("footer").inert = true;
    busy(importFile ? "Opening CSV…" : "Generating " + format(Number(value)) + " entries…");
    try {
      if (importFile) {
        const file = await capillary.dialog.openText();
        if (session !== generation || !file) return;
        await capillary.invoke("transactions.import", transactionsCSV(file.text));
        if (session !== generation) return;
        selector.querySelector("[value=csv]")?.remove();
        selector.add(new Option(file.name, "csv"));
        source = "csv";
      } else {
        await capillary.invoke("transactions.generate", Number(value));
        if (session !== generation) return;
        selector.querySelector("[value=csv]")?.remove();
        source = value;
      }
      replaced = true;
      sort = direction = "";
    } catch (error) {
      if (session === generation) $("#explorer-error").textContent = error.message;
    } finally {
      if (session === generation) {
        if (source) selector.value = source;
        selector.disabled = $("#import").disabled = false;
        $("#criteria").inert = $("#viewport").inert = $("footer").inert = !source;
        if (previousFocus === selector || previousFocus === $("#import")) previousFocus.focus();
        if (replaced) clearFilters();
        else if (refresh && source) query();
        else {
          $("#range").textContent = previous;
          busy("");
        }
      }
    }
  }

  $("#memo").oninput = () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => query(), 220);
  };
  $("#flow").onchange = $("#status").onchange = () => query();
  $("#reset").onclick = clearFilters;
  $("#source").onchange = () => replace(false);
  $("#import").onclick = () => replace(true);
  for (const head of heads) head.onclick = () => {
    direction = sort === head.dataset.sort && direction === "asc" ? "desc" : "asc";
    sort = head.dataset.sort;
    query();
  };
  // Ignore page actions against obsolete counts during a filter change.
  function navigate(start) {
    if (modal.getAttribute("aria-busy") === "false" && start !== offset) query(start);
  }
  $("#previous").onclick = () => navigate(Math.max(0, offset - limit));
  $("#next").onclick = () => navigate(offset + limit);
  $("#page").onchange = e => {
    if (e.target.reportValidity()) navigate((e.target.valueAsNumber - 1) * limit);
  };
  $("#page").onkeydown = e => {
    if (e.key === "Enter") e.target.onchange(e);
  };
  $("#done").onclick = () => modal.close();
  modal.onclose = () => {
    generation++;
    revision++;
    clearTimeout(debounce);
    debounce = null;
    busy("");
    capillary.invoke("transactions.clear").catch(error => console.error(error.message));
    $("#source").querySelector("[value=csv]")?.remove();
    $("#memo").value = "";
    render({ rows: [], sum: 0, total: 0 }, 0);
    source = "";
  };
  return () => {
    $("#source").value = "10000";
    modal.showModal();
    replace(false);
    $("#done").focus();
  };
}
