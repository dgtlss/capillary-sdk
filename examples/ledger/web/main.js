(() => {
  "use strict";
  const ui = CapillaryUI;
  const $ = selector => document.querySelector(selector);
  const { accounts, categories, icons } = Ledger;
  const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const month = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  const key = capillary.app.platform === "macos" ? "⌘" : "Ctrl+";
  let view, book, visible = [], ready = false, bookId;
  ui.theme();

  function icon(id) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#" + id);
    svg.setAttribute("aria-hidden", "true");
    svg.append(use);
    return svg;
  }
  function label(name, symbol) {
    const text = document.createElement("span");
    text.textContent = name;
    const row = document.createElement("span");
    row.className = "named";
    row.append(icon(symbol), text);
    return row;
  }

  const nodes = [
    { id: "all", label: "All transactions" },
    { id: "accounts", label: "Accounts", children: accounts.map(name => ({ id: name, label: name })) },
    { id: "categories", label: "Categories", children: categories.map(name => ({ id: name, label: name })) },
  ];
  const filters = ui.tree($("#filters"), {
    label: "Filter transactions", nodes, expanded: ["accounts", "categories"], rowHeight: 36,
    render(node) {
      const symbol = icons[categories.indexOf(node.id)] || (accounts.includes(node.id) ? "card" : node.id);
      return label(node.label, symbol);
    },
    onSelect: () => refresh(),
  });
  function cell(field, label, options) {
    return row => ({
      title: "Edit " + label.toLowerCase(),
      field: { label, value: row[field], required: true, ...options },
      async onSubmit(value) {
        await save(row, { ...row, [field]: value.trim() });
      },
    });
  }
  const table = ui.grid($("#entries"), {
    sort: { column: 0, direction: "descending" },
    label: "Transactions, press Enter to edit", rowHeight: 50,
    empty: "No transactions in this view",
    columns: [
      { label: "Date", compare: (a, b) => a.date.localeCompare(b.date),
        editor: cell("date", "Date", { type: "date" }),
        width: "minmax(68px, .7fr)", render: row => day.format(Date.parse(row.date)) },
      { label: "Description", compare: (a, b) => a.name.localeCompare(b.name),
        editor: cell("name", "Description", { maxLength: 80 }),
        width: "minmax(0, 2fr)", render: row => {
          const item = label(row.name, icons[categories.indexOf(row.category)]);
          item.dataset.group = icons[categories.indexOf(row.category)];
          item.title = row.name;
          return item;
        } },
      { label: "Category", compare: (a, b) => a.category.localeCompare(b.category),
        editor: cell("category", "Category", { options: categories }),
        width: "minmax(0, 1fr)", render: row => row.category },
      { label: "Account", compare: (a, b) => a.account.localeCompare(b.account),
        editor: cell("account", "Account", { options: accounts }),
        width: "minmax(0, 1fr)", render: row => row.account },
      { label: "Amount", compare: (a, b) => a.amount - b.amount,
        editor: row => ({
          title: "Edit amount",
          field: { label: row.amount < 0 ? "Expense (£)" : "Income (£)", required: true,
            value: (Math.abs(row.amount) / 100).toFixed(2), inputMode: "decimal" },
          async onSubmit(value) {
            const amount = await capillary.invoke("amount.parse", value);
            await save(row, { ...row, amount: Math.sign(row.amount) * amount });
          },
        }),
        width: "minmax(126px, 1.15fr)", render: row => {
          const amount = document.createElement("span");
          amount.className = row.amount > 0 ? "positive" : "negative";
          amount.textContent = (row.amount > 0 ? "+" : "") + money.format(row.amount / 100);
          return amount;
        } },
    ],
    onActivate: row => edit(row),
  });
  const split = ui.split($("#workspace"), { label: "Filter width", min: 180, max: 320, size: 222, reserve: 440 });

  let running = true;
  const graph = ui.chart($("#chart"), { label: "Cash flow on active dates", format: value => money.format(value / 100) });
  ui.segmented($("#graph-mode"), {
    label: "Cash flow chart", items: ["Running total", "Daily net"],
    onChange(mode) { running = mode === "Running total"; chart(); },
  });
  function chart() {
    const daily = new Map();
    for (const row of visible) daily.set(row.date, (daily.get(row.date) || 0) + row.amount);
    const dates = [...daily.keys()].sort();
    let total = 0;
    const points = dates.map(date => {
      total += daily.get(date);
      return { label: day.format(Date.parse(date)), value: running ? total : daily.get(date) };
    });
    graph.set(points, running ? "line" : "bar");
    $("#from").textContent = points[0]?.label || "";
    $("#to").textContent = points.length > 1 ? points.at(-1).label : "";
    $("figure").hidden = !points.length;
  }

  function arrange() {
    const content = document.createElement("div");
    const list = document.createElement("div");
    const done = document.createElement("button");
    done.className = "cui-button cui-primary";
    done.textContent = "Done";
    const hint = document.createElement("p");
    hint.textContent = "Drag or use the arrows to change the sidebar order for this session.";
    const actions = document.createElement("div");
    actions.className = "cui-actions";
    actions.append(done);
    content.append(hint, list, actions);
    const group = nodes.find(node => node.id === "categories");
    ui.reorder(list, {
      label: "Categories", items: group.children, name: node => node.label,
      onChange(items) {
        group.children = items;
        filters.set(nodes, filters.selected.id);
      },
    });
    const modal = ui.dialog({ title: "Arrange categories", content });
    done.onclick = () => modal.close();
  }

  function periods(selected) {
    const months = [...new Set(book.rows.map(entry => entry.date.slice(0, 7)))].sort().reverse();
    const control = $("#month");
    control.replaceChildren(new Option("All dates", ""));
    for (const value of months) control.add(new Option(month.format(Date.parse(value + "-01")), value));
    control.value = months.includes(selected) ? selected : "";
  }

  function refresh(selected) {
    if (!ready) return;
    const { id } = filters.selected;
    const group = categories.includes(id) || accounts.includes(id);
    $("#heading").textContent = group ? id : "Transactions";
    const query = view.search.trim().toLowerCase();
    $("#query").hidden = !view.search;
    $("#query").textContent = "Clear search “" + view.search + "” ×";
    visible = book.rows.filter(row =>
      (!group || row.account === id || row.category === id) &&
      row.date.startsWith($("#month").value) &&
      [row.name, row.date, row.account, row.category].some(value => value.toLowerCase().includes(query))
    );
    table.set(visible, visible.indexOf(selected));
    let income = 0, expenses = 0;
    for (const entry of visible) {
      if (entry.amount > 0) income += entry.amount;
      else expenses -= entry.amount;
    }
    $("#income").textContent = money.format(income / 100);
    $("#expenses").textContent = money.format(expenses / 100);
    $("#net").textContent = money.format((income - expenses) / 100);
    $("#count").textContent = visible.length + (visible.length === 1 ? " transaction" : " transactions") +
      (selected && !visible.includes(selected) ? " · Saved outside this filter" : "");
    $("#edit").disabled = $("#delete").disabled = !visible.length;
    chart();
  }

  function report(message) {
    $("#failure").textContent = message;
    $("#failure").hidden = !message;
  }
  async function load(id) {
    ready = false;
    $("#workspace").inert = true;
    try {
      const next = Ledger.book(capillary.store, id);
      await next.load();
      book = next;
      bookId = id;
      filters.select("all");
      periods(id === "sample" ? book.rows.map(row => row.date).sort().at(-1)?.slice(0, 7) : "");
      report("");
    } catch (error) {
      report(error.message);
      if (!book) return;
    } finally {
      $("#book").value = bookId || id;
      $("#workspace").inert = !book;
      ready = Boolean(book);
    }
    refresh();
    document.body.dataset.loaded = "true";
  }

  async function save(row, entry) {
    await book.save(row, entry);
    periods($("#month").value ? entry.date.slice(0, 7) : "");
    refresh(entry);
  }
  function edit(row) {
    const current = filters.selected.id;
    ui.form({
      title: row ? "Edit transaction" : "New transaction",
      fields: [
        { name: "name", label: "Description", value: row?.name, maxLength: 80, required: true,
          validate: value => value.trim() ? "" : "Enter a description." },
        { name: "type", label: "Type", options: ["Expense", "Income"], value: row?.amount > 0 ? "Income" : "Expense" },
        { name: "amount", label: "Amount (£)", required: true, inputMode: "decimal", placeholder: "0.00",
          value: row ? (Math.abs(row.amount) / 100).toFixed(2) : "" },
        { name: "date", label: "Date", type: "date", required: true, value: row?.date || Ledger.dateKey(new Date()) },
        { name: "category", label: "Category", options: categories,
          value: row?.category || (categories.includes(current) ? current : "Other") },
        { name: "account", label: "Account", options: accounts,
          value: row?.account || (accounts.includes(current) ? current : accounts[0]) },
      ],
      async onSubmit(values) {
        const { name, date, category, account } = values;
        const amount = await capillary.invoke("amount.parse", values.amount);
        const entry = { name: name.trim(), date, category, account, amount: values.type === "Expense" ? -amount : amount };
        await save(row, entry);
      },
    });
  }
  function remove() {
    const row = table.selected;
    if (!row) return;
    ui.form({
      title: "Delete transaction?", fields: [], submit: "Delete", danger: true,
      description: row.name + " · " + money.format(row.amount / 100) + " on " + row.date + " will be removed permanently.",
      async onSubmit() {
        const next = table.rows[table.index + 1] || table.rows[table.index - 1];
        await book.save(row);
        periods($("#month").value);
        refresh(next);
      },
    });
  }
  async function exportCSV() {
    try {
      if (!visible.length) throw new Error("No matching transactions to export.");
      await capillary.dialog.saveText("Ledger-" + ($("#month").value || "all") + ".csv", Ledger.csv(table.rows));
    } catch (error) {
      ui.form({ title: "Export unavailable", fields: [], description: error.message, submit: "OK", onSubmit() {} });
    }
  }
  async function clearSearch() {
    try { await capillary.invoke("search.clear"); } catch (error) { report(error.message); }
  }
  const explore = ledgerExplorer(money);
  $("#explore").onclick = explore;
  const palette = ui.palette({ commands: [
    { label: "New transaction", hint: key + "N", keywords: "add expense income", run: () => edit() },
    { label: "Export matching transactions to CSV", hint: key + "E", run: exportCSV },
    { label: "Show all transactions", keywords: "clear filters search", run() {
      filters.select("all");
      $("#month").value = "";
      refresh();
      clearSearch();
    } },
    { label: "Switch to My ledger", run: () => load("mine") },
    { label: "Switch to Sample studio", run: () => load("sample") },
    { label: "Explore large books", keywords: "CSV import million dataset", run: explore },
    { label: "Arrange categories", run: arrange },
    { label: "Narrow filters", run: () => split.resize(180) },
    { label: "Widen filters", run: () => split.resize(280) },
    { label: "Reset filter width", run: () => split.resize(222) },
  ] });
  $("#month").onchange = () => refresh();
  $("#book").onchange = e => load(e.target.value);
  $("#add").onclick = () => edit();
  $("#edit").onclick = () => edit(table.selected);
  $("#delete").onclick = remove;
  $("#query").onclick = clearSearch;
  $("#arrange").onclick = arrange;
  $("#palette").onclick = palette.open;
  $("kbd").textContent = key + "K";
  capillary.on("action", action => {
    if (!ready || document.querySelector("dialog[open]")) return;
    if (action === "new") edit();
    if (action === "export") exportCSV();
    if (action === "commands") palette.open();
  });
  function update(next) {
    const changed = view?.search !== next.search;
    view = next;
    ui.theme(view.appearance.toLowerCase());
    if (changed) refresh();
  }
  capillary.state("view").subscribe(update, error => report(error.message));
  capillary.invoke("view.read").then(initial => {
    if (!view) update(initial);
    return load("sample");
  }).catch(error => report(error.message));
})();
