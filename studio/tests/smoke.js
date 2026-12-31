const $ = selector => document.querySelector(selector);
const check = (condition, reason) => { if (!condition) throw Error(reason); };
const wait = async test => {
  for (let i=0; i<150; i++) {
    if (test()) return;
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  throw Error("Studio timeout · "+document.body.innerText.slice(-300));
};
await wait(()=>$("#offline") || $("#projects"));
if ($("#offline")) {
  check($("#offline").textContent.includes("capillary studio"), "Missing launcher guidance");
  return {offline:true};
}
$("#scroll").focus();
check(document.activeElement === $("#scroll"), "Project details must support keyboard scrolling");
const project = $("#projects").value;
const name = $("h1").textContent;
const rejected = await capillary.invoke("studio.request",{kind:"release",value:"--publish",project:0}).then(()=>false,e=>e.code);
check(rejected==="invalid_argument","Unexpected release option permitted");
for (const button of document.querySelectorAll("nav button")) {
  button.click();
  check(document.body.dataset.page===button.dataset.page,"Navigation failed");
  check($("#scroll").scrollWidth<=$("#scroll").clientWidth+1,"Overflow on "+button.dataset.page);
}
for (const [kind,value] of [["security","--inspect"],["security-inspect","../"],["add","@capillary/auth"],["install-plugin","@capillary/auth"],["catalog","https://example.org"],["components","../"],["db-open","other.db"],["db-table","SELECT 1"],["inspect","../"],["create","../app"],["debug","--publish"],["profile","--script"],["export-profile","../report.json"]]) {
  const code = await capillary.invoke("studio.request",{kind,value}).then(()=>false,e=>e.code);
  check(code==="invalid_argument","Untrusted argument permitted for "+kind);
}
await capillaryTest.control("main","appearance","Dark");
await wait(()=>document.documentElement.dataset.theme==="dark");
$("#theme").click();
await wait(()=>document.documentElement.dataset.theme==="system");
check(await capillaryTest.controlValue("main","appearance")==="System","Settings did not follow the footer");
const go = name=>$("nav [data-page="+name+"]").click();
const edit = (id,value)=>{
  const field = $("#edit-"+id);
  field.value = value;
  field.dispatchEvent(new Event("input",{bubbles:true}));
};
const key = (button,value)=>button.dispatchEvent(new KeyboardEvent("keydown",{key:value,bubbles:true,cancelable:true}));
const manifest = $("nav [data-page=Manifest]");
manifest.focus();
key(manifest,"ArrowDown");
check(document.activeElement.dataset.page==="Designer" && $("#proof"),"Keyboard navigation failed");
edit("title",'Tests " ${title} <svg>');
edit("width","200");
check($("#copy-window").disabled && $("#blood").hidden,"Invalid dimensions allowed");
edit("width","720");
edit("titlebar","unified");
$("#edit-vibrancy").click();
$("[data-add=toolbar]").click();
edit("kind","search");
edit("label","Find");
$("[data-add=toolbar]").click();
edit("label","New");
$('[data-move="-1"]').click();
check($(".proof-tools button").textContent==="New","Reorder failed");
$("#remove-control").click();
$("[data-add=sidebar]").click();
edit("kind","toggle");
edit("value","true");
$("[data-add=settings]").click();
edit("kind","select");
edit("items","Light\nLight");
check($("#copy-window").disabled,"Duplicate choices permitted");
edit("items","Light\nDark");
edit("value","Dark");
check($("#blood").textContent.includes('value: "Dark"') && !$("#copy-window").disabled,"Control export failed");
check($("#scroll").scrollWidth<=$("#scroll").clientWidth+1,"Overflow while editing");
go("Permissions");
$("[data-grant=SQLite]").click();
edit("commands","cap.exit");
check($("#copy-grants").disabled,"Reserved command accepted");
edit("commands","search.run, save");
check($("#blood").textContent.includes("permissions: [.SQLite]"),"Grant missing");
$("#add-window").click();
check(!$("[data-grant=SQLite]").checked,"New window inherited grants");
$("#window-id").value="0";
$("#window-id").dispatchEvent(new Event("change",{bubbles:true}));
check($("[data-grant=SQLite]").checked,"Window grant lost");
go("Designer");
const output = $("#blood").textContent;
check(output.includes("permissions: [.SQLite]") && output.includes('kind: "search"') &&
  output.includes('vibrancy: true') && output.includes('titlebar: "unified"') &&
  output.includes('\\u{24}') && !$(".proof-title svg"),"Window export missing edits or unsafe string");
go("Plugins");
const {directory} = JSON.parse(await capillary.invoke("studio.read",null));
check(directory?.length && $("#plugin-search"),"Bundled plugin directory missing");
const search = text=>{
  $("#plugin-search").value = text;
  $("#plugin-search").dispatchEvent(new Event("input",{bubbles:true}));
};
search("missing <svg> plugin");
check($("#plugin-clear") && !$("#plugin-copy"),"Empty plugin results kept a stale action");
$("#plugin-clear").click();
for (const plugin of directory) {
  $(`[data-plugin="${plugin.name}"]`).click();
  const access = $(".plugin-access")?.textContent || "";
  check(plugin.permissions.every(name=>access.includes(name)) && plugin.commands.every(name=>access.includes(name)),
    "Missing declared permissions or commands");
  if (plugin.permissions.includes("SQLite")) check(access.includes("In window draft"),"Window draft comparison missing");
  check(!$(".plugin-detail [data-action]") && !$(".plugin-detail [data-grant]"),"Directory exposed an SDK action");
  check($(".plugin-command code").textContent===`capillary add ${plugin.name}@${plugin.version}`,"Wrong install target");
  check($("#scroll").scrollWidth<=$("#scroll").clientWidth+1,"Plugin detail overflow");
}
key($('[data-plugin][aria-pressed=true]'),"Home");
check(document.activeElement.dataset.plugin===directory[0].name,"Plugin keyboard navigation failed");
const plugin = directory[directory.length-1];
search(plugin.name.toUpperCase());
check($(`[data-plugin="${plugin.name}"]`) && (directory.length===1 || document.querySelectorAll("[data-plugin]").length<directory.length),
  "Plugin search failed");
search("");
$("#plugin-category").value = plugin.category;
$("#plugin-category").dispatchEvent(new Event("change",{bubbles:true}));
check([...document.querySelectorAll("[data-plugin] span")].every(item=>item.textContent===plugin.category)
  && $(`[data-plugin="${plugin.name}"]`),"Category filter failed");
$('[data-plugin-view="Submit a plugin"]').click();
check($(".plugin-command code").textContent==="capillary plugin publish","Submission guidance missing");
$('[data-plugin-view="Built-in services"]').click();
check($('[data-value="sqlite"]'),"Built-in controls missing");
go("Designer");
check($("#blood").textContent===output,"Plugin review changed window grants or commands");
go("Database");
check($("[data-action=db-open]") && !$("#db-table"),"File opened without selection");
go("Releases");
$("[data-review=beta]").click();
check($("#channel").value==="beta" && $("article").textContent.includes("distribution/beta/"),"Review lost target");
$("nav [data-page=Updates]").click();
$("#channel").value = "nightly";
$("#channel").dispatchEvent(new Event("change",{bubbles:true}));
check($("article").textContent.includes("distribution/nightly/"),"Wrong output directory");
const change = index=>{
  $("#projects").value = index;
  $("#projects").dispatchEvent(new Event("change",{bubbles:true}));
};
change("1");
await wait(()=>$("#projects").value==="1" && document.body.dataset.page==="Overview");
change(project);
await wait(()=>$("#projects").value===project && $("h1").textContent===name);
go("Designer");
check($("#blood").textContent===output,"Draft lost when switching projects");
$("#mode").click();
check($("#create") && $(".app-page h2"),"Builder did not open for the current draft");
$("#example").click();
const input = (selector,value)=>{
  const el = $(selector);
  el.value = value;
  el.dispatchEvent(new Event("input",{bubbles:true}));
};
check($("#scroll").scrollWidth<=$("#scroll").clientWidth+1,"Overflow in builder");
check($(".app-page h2").textContent==="Weekend hike","Example did not open");
input("#block-value","Trail map\n<svg>\nTea");
check(!$(".app-page svg") && $(".app-page li span").textContent==="Trail map","Missing or unsafe live content");
input("#live-toolbar input","tea");
check(document.querySelectorAll(".app-page li:not([hidden])").length===1,"Search did not filter");
input("#live-toolbar input","");
$(".app-page li input").click();
$("#live-settings input").click();
check($(".app-page li").hidden,"Hide packed gear did not work");
$("#live-toolbar button").click();
check($(".app-page output").value==="1","Native action not simulated");
$("#reset-preview").click();
check($(".app-page output").value==="0" && !$(".app-page li").hidden,"Preview state leaked into draft");
input("#new-block","Counter");
$("#add-block").click();
input("#block-value","invalid");
check($("#create").disabled,"Invalid counter accepted");
input("#block-value","12");
$('[data-shift="-1"]').click();
check(document.querySelectorAll(".app-page output")[1].value==="12","Block move lost edits");
$("#delete-block").click();
input("#app-name","../escape");
check($("#create").disabled,"Folder traversal accepted");
input("#app-name","Trail List");
check(!$("#create").disabled,"Valid draft rejected");
$("#edit-native").click();
$(".proof-tools button:nth-child(2)").click();
edit("action","Clear completed");
$("#mode").click();
$(".app-page li input").click();
$("#live-toolbar button").click();
check(document.querySelectorAll(".app-page li").length===2,"Edited action missing");
go("Development");
check($("#logs") && $('[data-action="debug"]'),"Debug console missing");
input("#log-search","no results");
input("#log-level","Errors");
go("Overview");
const oldPicker = $("#projects");
await capillaryTest.menu("refresh");
await wait(()=>$("#projects") !== oldPicker);
await wait(()=>!document.body.hasAttribute("aria-busy") && $("#status").hidden);
check(document.querySelectorAll("nav [aria-current=page]").length===1,"No active destination");
check(!$("#status").classList.contains("warn"),"Refresh failed");
return {connected:true, sections:document.querySelectorAll("nav button").length, project:name};
