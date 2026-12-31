// One storage key per book. A rejected write never replaces the visible data.
const Ledger = (() => {
  const accounts = ["Current", "Credit card", "Cash"];
  const categories = ["Client work", "Workspace", "Software", "Travel", "Meals", "Supplies", "Other"];
  const icons = ["work", "space", "software", "travel", "meals", "supplies", "other"];
  function dateKey(d) {
    return [String(d.getFullYear()).padStart(4, "0"), String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0")].join("-");
  }

  // Three complete months of fictional studio activity.
  function sample(now) {
    const rows = [];
    const activity = [
      [28, "Northbank Studio", 185000, 0], [27, "East Coast Rail", -7240, 3, 1],
      [26, "Paper & Press", -13850, 5], [25, "Common Ground", -2460, 4, 2],
      [24, "Type Foundry", -6500, 2, 1], [23, "Juniper Books", 92500, 0],
      [21, "Kiln Printworks", -36800, 5], [20, "The Green Room", -4210, 4, 1],
      [19, "City Cycles", -840, 3], [18, "Corner Office", -32900, 1],
      [17, "Field Notes", 54000, 0], [16, "Cabinet Cloud", -1200, 2],
      [15, "Elm Street Deli", -1835, 4, 2], [14, "Aster & Co.", 112500, 0],
      [13, "Parcel Post", -1195, 6], [12, "Studio Supply", -24500, 5, 1],
      [11, "Union Rail", -9740, 3], [10, "Archive Press", 78000, 0],
      [9, "The Mill", -16000, 1], [8, "Frame Tools", -2400, 2, 1],
      [7, "Portside Café", -1620, 4, 2], [6, "Sunbeam Design", 145000, 0],
      [5, "Brush & Ink", -8610, 5], [4, "Gallery Pass", -2000, 6, 1],
      [3, "Metro Travel", -540, 3], [2, "Studio rent", -98000, 1],
    ];
    for (let month = 1; month <= 3; month++) {
      for (const [day, name, amount, group, account = 0] of activity) {
        rows.push({ name, amount: amount > 0 ? amount + (month - 1) * 6700 : amount,
          date: dateKey(new Date(now.getFullYear(), now.getMonth() - month, day)),
          category: categories[group], account: accounts[account] });
      }
    }
    return rows;
  }

  function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith("0000")) return false;
    const time = Date.parse(value + "T00:00:00Z");
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  }
  function valid(row) {
    return row && typeof row.name === "string" && row.name.trim() && row.name.length <= 80 &&
      !/[\x00-\x1f]/.test(row.name) && accounts.includes(row.account) && categories.includes(row.category) &&
      validDate(row.date) && Number.isSafeInteger(row.amount) && row.amount !== 0 && Math.abs(row.amount) <= 999999999;
  }

  function book(store, key) {
    let rows, busy = false;
    return {
      get rows() { return rows; },
      async load() {
        if (busy) throw new Error("Another operation is in progress.");
        busy = true;
        rows = undefined;
        try {
          const data = await store.get(key);
          if (data === null) rows = key === "sample" ? sample(new Date()) : [];
          else if (data.version === 1 && Array.isArray(data.rows) && data.rows.every(valid)) rows = data.rows;
          else throw new Error("Unrecognised ledger data. The stored book was left untouched.");
        } finally { busy = false; }
      },
      async save(previous, entry) {
        if (!rows || busy) throw new Error("Wait for this book to finish loading.");
        const next = rows.slice();
        const index = previous ? next.indexOf(previous) : next.length;
        if (index < 0) throw new Error("That entry is no longer in this book.");
        if (entry && !valid(entry)) throw new Error("Check the name, amount and four-digit year.");
        if (entry) next[index] = entry;
        else if (previous) next.splice(index, 1);
        else throw new Error("Select an entry first.");
        busy = true;
        try {
          await store.set(key, { version: 1, rows: next });
          rows = next;
        } finally { busy = false; }
      },
    };
  }

  function csv(rows) {
    function quote(text) {
      // Neutralise formulas even when the description begins with whitespace.
      const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    }
    const lines = ["Date,Description,Category,Account,Amount (GBP)"];
    for (const row of rows) {
      lines.push([row.date, quote(row.name), quote(row.category), quote(row.account), (row.amount / 100).toFixed(2)].join(","));
    }
    return lines.join("\r\n") + "\r\n";
  }

  return { book, sample, accounts, categories, icons, csv, dateKey, validDate };
})();
