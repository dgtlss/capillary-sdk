const check = (ok, message) => { if (!ok) throw Error(message); };
const ds = capillary.dataset("parcels");
const view = ds.filter({depot: "Leeds"}).sort("grams", "desc");
check(await view.count() === 250000, "Filtered count");
const rows = await view.range(249998, 100);
check(rows.length === 2 && rows[0].grams === 100 && rows[0].reference < rows[1].reference, "Stable final page");
check((await view.range(250000, 20)).length === 0, "End of view");
check(await ds.filter({depot: {contains:"arDI"}}).count() === 250000, "Partial matching");
check(await ds.filter({reference: {greaterThan: 10000000, lessThan: 10000003}}).sum("grams") === 9773, "Range aggregate");
check((await ds.range(0, 1))[0].reference === 10000000, "Unmodified source");
for (const invalid of [{filter: {depot: 0}}, {sort:"unknown"}, {sum:"depot"}, {limit:501}]) {
  check(await ds.query(invalid).then(() => false, () => true), "Invalid query accepted");
}
const report = ds.filter({reference: {greaterThan: 10000000, lessThan: 10000003}});
const job = report.queryJob({sum: "grams", limit: 1}, {priority: "low"});
check(typeof job.cancel === "function", "Cancellable query");
const page = await job;
check(page.total === 2 && page.sum === 9773 && page.rows[0].reference === 10000001, "Independent report");
check(document.querySelectorAll("tbody tr").length === 100, "Visible rows");
return {total: await ds.count(), last: rows[1]};
