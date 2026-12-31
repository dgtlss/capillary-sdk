"use strict";

const securityUI = {};
function resetSecurity() {
  Object.assign(securityUI,{profile:"desktop", section:0, severity:"All", review:"All"});
}
resetSecurity();

function securityReadiness(report) {
  if (!report) return "Not scanned";
  if (!report.passed || report.checks.some(c=>["failed","expired"].includes(c.status))) return "Checks failed";
  if (!report.windows.length || report.plugins.some(p=>!p.verified) || !report.checks.length ||
      report.checks.some(c=>c.status==="unknown")) return "Needs review";
  return "Checks passed";
}

function securityOverview(report) {
  const {windows,plugins,checks,findings,verified,failOn,profile,time} = report;
  const pending = checks.filter(c=>c.status==="unknown").length;
  const failed = checks.filter(c=>["failed","expired"].includes(c.status)).length;
  const unverified = plugins.filter(p=>!p.verified).length;
  const issues = [!report.passed && "Warden policy failed", !windows.length && "Windows not inspected",
    unverified && unverified+" unverified "+(unverified===1?"plugin":"plugins"),
    failed && failed+" failed or expired "+(failed===1?"review":"reviews"),
    pending && pending+" unreviewed "+(pending===1?"check":"checks")];
  const status = securityReadiness(report);
  const metrics = [
    ["Warden",findings.length+" open"],
    ["Windows",windows.length ? windows.length+" inspected" : "Not inspected"],
    ["Plugins",plugins.length ? (plugins.length-unverified)+" of "+plugins.length+" verified" : "None listed"],
    ["OWASP Advisor",verified+" of "+checks.length+" verified"]
  ];
  return `<section class="security-overview panel">
    <div class="section"><h2>Release readiness · <span class="${status==="Checks failed"?"warn":status==="Checks passed"?"positive":""}">${status}</span></h2>
      ${jump("Releases","Release dashboard")}</div>
    <p>${issues.filter(Boolean).join(" · ") || "Check signing and distribution separately before release."}</p>
    <div class="security-meta">Production · Threshold ${esc(failOn)} · ${esc(capital(profile))} review · ${esc(date(time))}</div>
    <div class="security-sections" role="group" aria-label="Security reports">${metrics.map(([name,summary],i)=>
      `<button id="security-section-${i}" data-security-section="${i}" aria-pressed="${securityUI.section===i}">
        <strong>${name}</strong><span>${summary}</span></button>`).join("")}</div>
  </section>`;
}

function securityFilter(key,label,values) {
  return `<label>${label}<select id="security-${key}">${options(["All",...new Set(values)],securityUI[key])}</select></label>`;
}

function securityRow(status, title, subtitle, body, open=false) {
  const tone = ["high","critical","failed"].includes(status) ? "warn" :
    ["medium","expired"].includes(status) ? "caution" : status==="verified" ? "positive" : "";
  return `<details ${open?"open":""}><summary><span class="security-level ${tone}">${esc(status==="na"?"N/A":capital(status))}</span>
    <span><strong>${esc(title)}</strong>${subtitle}</span>${icon("next")}</summary>
    <div class="security-body">${body}</div></details>`;
}

function securityFinding(f,i) {
  return securityRow(f.severity,f.title,
    `${f.added?'<b class="security-new">New</b>':""}<code>${esc(f.id)} · ${esc(f.path)}</code>`,
    `<p>${esc(f.detail)}</p><strong>How to fix</strong><p>${esc(f.fix)}</p>`,i===0);
}

function securityFindings({findings,changes}) {
  const labels = findings.map(f=>capital(f.severity));
  if (changes?.added) labels.push("New");
  const filter = securityUI.severity;
  const matches = findings.filter(f=>filter==="All" || filter===capital(f.severity) || filter==="New" && f.added);
  const rows = matches.map(securityFinding);
  const delta = changes ?
    `<p class="security-delta">Since ${esc(date(changes.time))} · ${changes.added} new · ${changes.resolved.length} resolved</p>` :
    '<p class="security-delta">Repeat this scan mode to compare findings.</p>';
  const resolved = changes?.resolved.length ? head("Resolved since last scan")+
    table(["Rule","Finding","Path"],changes.resolved.map(f=>[esc(f.id),esc(f.title),esc(f.path)])) : "";
  return head("Warden findings",findings.length?securityFilter("severity","Show",labels):"")+delta+
    (rows.length?`<div class="panel security-list">${rows.join("")}</div>`:
      blank(findings.length?"No findings match this filter.":"No Warden findings for this scan."))+resolved;
}

function securityWindows({windows,services}) {
  return head("Window permissions",jump("Permissions","Edit window drafts"))+
    (windows.length ? table(["Window","Permissions","Commands"],windows.map(w=>[
      `<code>${esc(w.id)}</code>`,esc(w.permissions.join(", ") || "None"),esc(w.commands.join(", ") || "None")])) :
      blank("Window access is unknown. Choose Inspect &amp; scan… only if you trust the project. Studio will ask before running its Blood configuration."))+
    pair("Configured services",services.join(", ") || "None")+
    '<p>Grant only the permissions and commands each window needs. Save changes in <code>src/main.blood</code> and inspect again.</p>';
}

function securityPlugins({plugins,findings}) {
  const issues = findings.filter(f=>f.id==="W-LOCK" || f.id.startsWith("W-PLUGIN-"));
  return head("Plugin health",'<button class="link" id="security-plugins">Inspect locked plugins'+icon("next")+'</button>')+
    (plugins.length ? table(["Package","Version","Requested access","Verification"],plugins.map(p=>[
      `<code>${esc(p.name)}</code>`,esc(p.version),esc(p.permissions.join(", ") || "None"),
      p.verified?'<strong class="positive">Verified</strong>':'<strong class="warn">Unverified</strong>'])) :
      blank("Warden listed no plugins. Check any lockfile findings before release."))+
    '<p>Verification covers installed files, the locked digest and the publisher in the bundled catalog. Check advisories separately.</p>'+
    (issues.length?head("Plugin findings")+`<div class="panel security-list">${issues.map(securityFinding).join("")}</div>`:"");
}

function securityAdvisor({checks,profile}) {
  const names = {unknown:"Unreviewed",failed:"Failed",verified:"Verified",expired:"Expired",na:"N/A"};
  const matches = checks.filter(c=>securityUI.review==="All" || names[c.status]===securityUI.review);
  const rows = matches.map(c=>{
    const refs = ["OWASP Top 10 "+c.top10, c.asvs.length && "ASVS "+c.asvs.join(", "),
      c.warden.length && "Warden "+c.warden.join(", ")].filter(Boolean);
    return securityRow(c.status==="unknown"?"unreviewed":c.status,c.title,
      `<code>${esc(c.id)} · ${esc(c.area)}${c.expires?" · Expires "+esc(c.expires):""}</code>`,
      `<p>${esc(c.guidance)}</p><div class="security-meta">${esc(refs.join(" · "))}</div>`);
  });
  return head("OWASP Advisor · "+esc(capital(profile)),securityFilter("review","Status",checks.map(c=>names[c.status])))+
    '<p>Record evidence with <code>capillary owasp review</code> in the project folder, then scan again. Coverage counts all checks, including N/A.</p>'+
    (rows.length?`<div class="panel security-list">${rows.join("")}</div>`:blank("No checks listed."));
}

function securityView() {
  const report = state.reports.security;
  const profile = esc(securityUI.profile);
  const setup = `<div class="editor-top"><h1>Security Centre</h1>
      <label>Review<select id="security-profile" ${state.running?"disabled":""}>${options(["desktop","connected","sensitive"],securityUI.profile)}</select></label>
      ${button("security-inspect","Inspect &amp; scan…","",profile)}
      ${button("security","Static scan","",profile,"primary")}</div>
    ${report && report.profile!==securityUI.profile?`<p role="status">Showing the ${esc(report.profile)} review. Scan again to apply the ${profile} profile.</p>`:""}`;
  const intro = `<section class="panel security-intro">
    ${head("Review before release")}
    <p>A static scan checks local files without running the app. Warden applies its production policy. OWASP Advisor shows which checks still need evidence.</p>
    ${head("Include window permissions")}
    <p>Inspect &amp; scan… runs the project’s Blood configuration after native confirmation. Use it only with code you trust. Designer drafts stay unchanged.</p>
    ${pair("Project",state.project.config.name+" · v"+state.project.config.version)}
    ${pair("Release readiness","Not scanned")}
  </section>`;
  const sections = [securityFindings,securityWindows,securityPlugins,securityAdvisor];
  return `<div class="security">${setup}${report?securityOverview(report)+sections[securityUI.section](report):intro}</div>`;
}

document.addEventListener("change",event=>{
  const input = event.target;
  for (const key of ["profile","severity","review"]) {
    if (input.id!=="security-"+key) continue;
    securityUI[key] = input.value;
    render();
    document.getElementById(input.id).focus();
  }
});

document.addEventListener("click",event=>{
  const b = event.target.closest("button");
  if (!b) return;
  if (b.dataset.securitySection) {
    securityUI.section = Number(b.dataset.securitySection);
    render();
    document.getElementById(b.id).focus();
  } else if (b.id==="security-plugins") {
    inspection.view = "Plugins";
    navigate("Inspector");
    $('nav [aria-current="page"]').focus();
  } else if (["security","security-inspect"].includes(b.dataset.action)) {
    securityUI.severity = securityUI.review = "All";
  }
});

document.addEventListener("keydown",event=>{
  const b = event.target.closest("[data-security-section]");
  if (!b) return;
  const i = Number(b.dataset.securitySection);
  const next = {ArrowLeft:(i+3)%4,ArrowRight:(i+1)%4,Home:0,End:3}[event.key];
  if (next===undefined) return;
  event.preventDefault();
  $("#security-section-"+next).click();
});
