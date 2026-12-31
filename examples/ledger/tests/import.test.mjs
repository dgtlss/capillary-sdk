import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = name => readFileSync(new URL("../web/" + name, import.meta.url), "utf8");
const { Ledger, transactionsCSV: parse } = vm.runInNewContext(
  source("book.js") + "\n" + source("import.js") + "\n({ Ledger, transactionsCSV })", { TextEncoder });

test("accept an exported Ledger book without rounding or interpreting descriptions", () => {
  const rows = parse(Ledger.csv([{ date: "2024-02-29", name: 'Café, "A"', category: "Meals", account: "Cash", amount: -123 }]));
  assert.deepEqual({ ...rows[0] }, { date: "2024-02-29", memo: 'Café, "A"', amount: "-1.23", status: "completed" });
});

test("quoted lines, BOM, reordered headings, optional fields and no trailing newline", () => {
  const rows = parse('\uFEFFStatus,Amount,Memo\nPending,+10,"First\nsecond"\n\n,1.2,<b>');
  assert.equal(rows.length, 2);
  assert.deepEqual({ ...rows[0] }, { memo: "First\nsecond", amount: "+10", date: "", status: "pending" });
  assert.equal(rows[1].memo, "<b>");
  assert.equal(rows[1].status, "completed");
});

test("reject ambiguous, malformed or oversized files", () => {
  for (const csv of ["", "memo,amount", "memo,amount,description\na,1,a", "memo,amount\nx,1,2",
    'memo,amount\n"a,1', 'memo,amount\n"a"b,1', "memo,amount,date\na,1,2026-02-29",
    "memo,amount\nx\0,1", "a,".repeat(32) + "a", "memo,amount\n" + "x,1\n".repeat(7501),
    "memo,amount\n" + "é".repeat(131072) + ",1"]) assert.throws(() => parse(csv));
});
