/// <reference path="../../renderer/capillary.d.ts" />
export {};
if (capillary.dataset) {
  const table = capillary.dataset<{amount:number}>("sales");
  const rows: Promise<{amount:number}[]> = table.filter({amount:{lessThan:100}}).sort("amount","desc").range(0, 25);
  const total: Promise<number> = table.sum("amount");
  if (table.queryJob) {
    const report = table.queryJob({sum: "amount"}, {priority: "low"});
    report.then(page => page.rows[0].amount.toFixed());
    report.cancel();
    // @ts-expect-error Priority belongs to compute options
    table.queryJob({priority: "low"});
  }
  // @ts-expect-error Only ascending or descending order
  table.sort("amount", "up");
}
