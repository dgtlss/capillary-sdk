// Run only through builder_smoke.py, with native decisions scoped to its private folder.
const $ = selector=>document.querySelector(selector);
const wait = async condition=>{
  for (let i=0; i<1200; i++) {
    if (condition()) return;
    if ($("#status.warn")) throw Error($("#status").textContent);
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw Error("Timed out · "+document.body.innerText.slice(-400));
};
await wait(()=>$("#projects"));
$("nav [data-page=Designer]").click();
$("#example").click();
$("#create").click();
await wait(()=>document.body.dataset.page==="Overview" && $("h1").textContent.includes("Field Kit"));
$("nav [data-page=Development]").click();
$('[data-action="debug"]').click();
await wait(()=>$("#logs").textContent.includes("Probe <svg>"));
if ($("#logs svg") || !$("#logs").textContent.includes("Page ready")) throw Error("Bad console output");
$("#log-level").value = "Errors";
$("#log-level").dispatchEvent(new Event("input",{bubbles:true}));
if ($("#logs").textContent.includes("Page ready") || !$("#logs").textContent.includes("Probe"))
  throw Error("Log filter failed");
$('article [data-action="stop"]').click();
await wait(()=>$('[data-action="debug"]') && !document.body.hasAttribute("aria-busy"));
$('[data-action="clear-console"]').click();
await wait(()=>!$("#logs").textContent.includes("Probe"));
return {created:true,console:true,liveReload:true};
