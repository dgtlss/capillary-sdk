const $ = s => document.querySelector(s);
const check = (ok,msg) => { if (!ok) throw Error(msg); };
async function until(fn,msg) {
  for (let i=0;i<240;i++) {
    if (fn()) return;
    await new Promise(r=>setTimeout(r,25));
  }
  throw Error(msg+" "+$("#notice").textContent);
}
const cell = (row,col=0) => $('[data-row="'+row+'"] [data-column="'+col+'"]');
await until(()=>document.body.dataset.loaded && cell(0)?.textContent, "Initial page");
check(document.documentElement.scrollWidth<=innerWidth+1, "Overflow");
const meta = await capillary.invoke("info");
check(!("path" in meta) && !("stamp" in meta), "File metadata leaked");
for (const op of ["import","files","drop","cap.dialog.openText"]) {
  check(await capillary.invoke(op, ["/example.csv"]).then(()=>false,()=>true), "Accepted "+op);
}
if (meta.kind !== "Sample") return {kind:meta.kind, rows:meta.count, first:cell(0).textContent};
if (meta.count !== 10000000) $("#sources button:nth-child(2)").click();
await until(()=>$(".cap-grid-view")?.getAttribute("aria-rowcount")==="10000001", "10M source");
$("#jump").value = "10000000";
$("#jump").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));
await until(()=>cell(9999999)?.textContent==="OR-10100000", "End of grid");
check(document.querySelectorAll(".cap-grid-row").length<80, "Unbounded DOM");
$("#sources button").click();
await until(()=>cell(0)?.textContent==="OR-100001", "Switch sample");
cell(0,1).click();
cell(0,1).dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
const input = $(".cap-grid-cell input");
check(input,"Editor");
input.value = "Winter studio";
input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
await until(()=>!$("#revert").disabled, "Edit");
$("#search").value = "WINTER";
$("#search").dispatchEvent(new Event("input"));
await until(()=>$(".cap-grid-view").getAttribute("aria-rowcount")==="2" && cell(0,1)?.textContent==="Winter studio", "Find edit");
$("#clear").click();
await until(()=>$(".cap-grid-view").getAttribute("aria-rowcount")==="100001" && cell(0)?.textContent, "Clear");
$(".cap-grid-heading:nth-child(6) button").click();
await until(()=>cell(0,5)?.textContent==="1", "Numeric sort");
const {generation} = await capillary.invoke("info");
const p = await capillary.invoke("query",{generation,ticket:301,text:"",desc:false,column:999});
check(p.done && p.count===100000,"Reset");
const [first] = await capillary.invoke("page",{generation,offset:0,limit:1});
check(first[1]==="Winter studio","Edit moved across sort");
await capillary.invoke("revert",generation);
{
  await capillaryTest.useTestFile("main");
  check(await capillary.dialog.saveText("test.csv",'Customer,Qty\r\n"Atlas, Inc.",12\r\nBirch,2\r\n'),"Save fixture");
  await capillaryTest.useTestFile("main");
  check(await capillary.dialog.importFile()===true,"Native picker");
  await until(()=>document.body.dataset.loaded==="CSV" && cell(0)?.textContent==="Atlas, Inc.","Native import");
  check(await capillary.invoke("page",{generation,offset:0,limit:1}).then(()=>false,()=>true),"Stale page");
}
return {tenMillion:true, edit:true, filter:true, sort:true};
