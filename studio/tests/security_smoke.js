// Run with security_smoke.py. The launcher cancels every native prompt.
const $ = selector=>document.querySelector(selector);
const check = (ok,reason)=>{ if (!ok) throw Error(reason); };
const wait = async test=>{
  for (let i=0; i<400; i++) {
    if ($("#status.warn")) throw Error($("#status").textContent);
    if (!document.body.hasAttribute("aria-busy") && test()) return;
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw Error("Security Centre timed out");
};
const fits = ()=>check($("#scroll").scrollWidth<=$("#scroll").clientWidth+1,"Security Centre overflow");
const select = (id,value)=>{
  $(id).value = value;
  $(id).dispatchEvent(new Event("change",{bubbles:true}));
  check(document.activeElement===$(id),"Lost filter focus");
};
const key = (key,index)=>{
  $(".security-sections [aria-pressed=true]").dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true}));
  check(document.activeElement===$("#security-section-"+index),"Lost keyboard navigation");
  fits();
};
await wait(()=>$("#projects"));
$("article [data-page=Security]").click();
check($(".security-list").textContent.includes("<button") && !$(".security-list button"),"Unsafe finding");
fits();
key("ArrowRight",1);
check($(".security td:nth-child(2)").textContent==="UserPresence","Window grant missing");
key("ArrowRight",2);
check($(".security table").textContent.includes("@sample/<svg>") && !$(".security table svg"),"Unsafe plugin");
key("End",3);
$(".security-list summary").click();
check($(".security-list").textContent.includes("<img") && !$(".security-list img"),"Unsafe guidance");
select("#security-review","Unreviewed");
select("#security-profile","sensitive");
key("Home",0);
$("[data-action=security-inspect]").click();
await wait(()=>$("#status").textContent==="Cancelled.");
check($("#security-section-1").textContent.includes("1 inspected"),"Cancellation discarded the snapshot");
$("[data-action=security]").click();
await wait(()=>$(".security-list")?.textContent.includes("W-CSP"));
check($("#security-section-1").textContent.includes("Not inspected"),"Static scan reused inspection");
check($(".security-meta").textContent.includes("Sensitive"),"Wrong review profile");
select("#security-severity","High");
check($(".security-body").textContent.includes("How to fix"),"Remediation missing");
$("[data-action=security]").click();
await wait(()=>$(".security-delta")?.textContent.includes("0 new"));
$(".security [data-page=Releases]").click();
check($("article [data-page=Security]").textContent.includes("Checks failed"),"Release status missing");
$("article [data-page=Security]").click();
fits();
return {security:true,static:true,keyboard:true};
