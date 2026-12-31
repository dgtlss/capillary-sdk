const $ = s => document.querySelector(s);
const check = (ok, message) => { if (!ok) throw Error(message); };
async function until(fn) {
  for(let i=0;i<5000;i++){
    if(fn()) return;
    if(!$("#notice").hidden) throw Error($("#notice").textContent);
    await new Promise(r=>setTimeout(r,25));
  }
  throw Error("Timed out loading fixture");
}
await until(()=>document.body.dataset.loaded);
const meta = await capillary.invoke("info");
if (meta.kind==="SQLite") {
  check(meta.tables.length===2, "Expected two tables");
  for (const name of ["orders","customers"]) {
    const table = [...document.querySelectorAll("#sources button")].find(el=>el.title===name);
    table.click();
    await until(()=>$("#title").textContent===name && document.body.dataset.loaded==="SQLite" &&
      $(".cap-grid-cell")?.textContent===(name==="orders"?"42":"1"));
  }
  return {tables:meta.tables.length};
}
check(meta.kind==="CSV" && meta.count===(meta.size>2e9?10000000:50000),"Partial index");
const start = performance.now();
$("#search").value="last, record";
$("#search").dispatchEvent(new Event("input"));
await until(()=>$(".cap-grid-view").getAttribute("aria-rowcount")==="2" && $(".cap-grid-cell").textContent==="999");
return {bytes:meta.size, rows:meta.count, searchMs:performance.now()-start};
