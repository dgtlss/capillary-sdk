// Only via inspector_smoke.py with native approval restricted to the temporary project.
const $ = selector=>document.querySelector(selector);
const check = (condition,reason)=>{ if (!condition) throw Error(reason); };
const wait = async condition=>{
  for (let i=0; i<800; i++) {
    if ($("#status.warn")) throw Error($("#status").textContent);
    if (!document.body.hasAttribute("aria-busy") && condition()) return;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw Error("Timed out · "+document.body.innerText.slice(-400));
};
const go = name=>$("nav [data-page="+name+"]").click();
const fits = ()=>check($("#scroll").scrollWidth<=$("#scroll").clientWidth+1,"Inspector overflow");
await wait(()=>$("#projects"));
go("Designer");
const draft = $("#blood").textContent;
go("Plugins");
$('[data-plugin="@capillary/clipboard"]').click();
check(!$("#plugin-install").disabled,"Compatible install blocked");
fits();
$("#plugin-install").click();
await wait(()=>$(".plugin-detail").textContent.includes("In manifest"));
$("#plugin-inspect").click();
check($('[data-locked="@capillary/clipboard"]'),"Locked package missing");
$('[data-action="components"]').click();
await wait(()=>$(".plugin-access").textContent.includes("Granted in main"));
check($(".plugin-access").textContent.includes("No matching window grant"),"Missing permission was hidden");
fits();
$('[data-inspection="Components"]').click();
check($(".plugin-access").textContent.includes("Copy <svg>") && !$(".plugin-access svg"),"Unsafe component label");
check($(".plugin-detail").textContent.includes("Reset Count"),"Missing menu");
fits();
$("#inspect-logs").click();
check($("#log-window").textContent.includes("main"),"Wrong console scope");
$("#log-window").click();
check(!$("#log-window"),"Could not clear window filter");
go("Designer");
check($("#blood").textContent===draft,"Inspector replaced the window draft");
go("Inspector");
$('[data-inspection="Plugins"]').click();
$('[data-action="verify-plugins"]').click();
await wait(()=>$("article").textContent.includes("Sources match lock"));
$("#scroll").scrollTop=0;
await new Promise(resolve=>setTimeout(resolve,100));
return {installed:true,components:true,grants:true,verified:true};
