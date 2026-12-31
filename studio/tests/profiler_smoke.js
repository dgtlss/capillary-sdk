// Run only via profiler_smoke.py, which limits native confirmations to the Counter template.
const $ = selector=>document.querySelector(selector);
const check = (condition, reason)=>{ if (!condition) throw Error(reason); };
const wait = async condition=>{
  for (let i=0; i<1600; i++) {
    if ($("#status.warn")) throw Error($("#status").textContent);
    if (condition() && !document.body.hasAttribute("aria-busy")) return;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw Error("Timed out · "+document.body.innerText.slice(-400));
};
const choose = (selector, value)=>{
  $(selector).value = value;
  $(selector).dispatchEvent(new Event("change",{bubbles:true}));
};
await wait(()=>$("#projects"));
$("nav [data-page=Performance]").click();
choose("#profile-count","10");
check($("[data-action=profile]").dataset.value==="10","Missing repeat count");
choose("#profile-count","3");
for (const [index, test] of ["startup","test","startup"].entries()) {
  choose("#profile-test",test);
  $("[data-action=profile]").click();
  await wait(()=>$("article [data-action=stop]"));
  await wait(()=>$("#profile-history")?.value===String(index+1));
  check(document.querySelectorAll(".launch-row").length===3,"Missing launch samples");
  check(document.querySelectorAll(".profile-summary dd").length===5,"Missing metrics");
  $("#launch-2").click();
  check($("#launch-2").getAttribute("aria-pressed")==="true" && $(".launch-detail h2").textContent==="Launch 3"
    && document.querySelectorAll(".launch-metrics strong").length===4, "Missing individual launch measurements");
  check($(".profile-tips strong"),"No performance guidance");
  check($("#scroll").scrollWidth<=$("#scroll").clientWidth+1,"Chart overflow");
  if (index===1) check($("#profile-base").disabled,"Mixed workload comparison");
}
check($("#profile-base").value==="1" && $(".delta"),"Missing startup comparison");
choose("#chart-metric","peakMemoryBytes");
check(!$(".phase-key") && $(".chart-caption").textContent.includes("MiB"),"Chart did not change units");
choose("#chart-metric","startupMs");
choose("#profile-base","0");
check(!$(".delta"),"Could not clear baseline");
choose("#profile-history","1");
$("[data-action=export-profile]").click();
await wait(()=>$("#status").textContent.includes(".json"));
choose("#profile-history","3");
check($("#profile-base").value==="1","Lost compatible baseline");
$("[data-action=refresh]").click();
await wait(()=>$("#status").hidden);
$("#scroll").scrollTop=0;
await new Promise(resolve=>setTimeout(resolve,150));
return {captures:3, comparison:true, export:true};
