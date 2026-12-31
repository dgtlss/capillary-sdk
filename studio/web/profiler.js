"use strict";

const profileMetrics = {
  startupMs: ["Median startup", "Startup", "Defer work that can wait until after the first window appears."],
  cpuMs: ["Max host CPU", "Host CPU", "Trace work on the host thread. Check startup loops and repeated bridge calls."],
  elapsedMs: ["Max elapsed", "Elapsed", "Check waits in the workload and shutdown. Elapsed time includes both."],
  peakMemoryBytes: ["Peak host RAM", "Host memory", "Look for large buffers or caches retained by the host during launch."],
  installedBytes: ["Release size", "Release size", "Compare bundled assets and libraries, then check the release optimization setting."]
};
const startupPhases = {
  earlyInit: ["Early init", "Check libraries and initialization work before the app creates state."],
  state: ["App state", "Move large reads and calculations out of start() until the first window is ready."],
  appKit: ["AppKit", "Compare a minimal window on this Mac to separate framework setup from app work."],
  webview: ["Web view", "Try opening secondary web views on demand. Compare a minimal page on the same Mac."],
  window: ["Window", "Try fewer initial controls and create secondary windows on demand."],
  navigation: ["Navigation", "Check blocking scripts and stylesheets. Defer assets that the first screen can do without."]
};

let selectedLaunch = 0;
let profileCount = "3", profileTest = false, selectedRun, baselineRun, chartMetric = "startupMs";

function syncProfiler(next, changed) {
  if (changed) {
    profileTest = false;
    profileCount = "3";
    chartMetric = "startupMs";
  }
  if (changed || next.profiles[0]?.number !== state?.profiles[0]?.number) {
    selectedLaunch = 0;
    selectedRun = next.profiles[0]?.number;
    baselineRun = undefined;
  }
}

function profileValue(key, value) {
  if (key.endsWith("Bytes")) return bytes(value);
  return value > 0 && value < .05 ? "<0.1 ms" : value.toFixed(1)+" ms";
}

function difference(key, current, previous) {
  const d = current - previous;
  if (d === 0) return '<span class="delta">Unchanged</span>';
  return `<span class="delta ${d>0?"higher":"lower"}">${d>0?"+":"−"}${esc(profileValue(key,Math.abs(d)))}</span>`;
}

function profileSummary(run, base) {
  return `<dl class="panel profile-summary">${Object.entries(profileMetrics).map(([key,[label]])=>
    `<div><dt>${label}</dt><dd>${esc(profileValue(key,run.metrics[key]))}
      ${base?difference(key,run.metrics[key],base.metrics[key]):""}</dd></div>`).join("")}</dl>`;
}

function launchChart(run, base) {
  const key = chartMetric;
  const phases = key==="startupMs" && run.medianPhasesMs;
  const keys = phases ? Object.keys(startupPhases) : [key];
  const format = v=>esc(profileValue(key,v));
  const max = Math.max(1,...run.samples.map(s=>s[key]),base?.metrics[key] || 0);
  const scale = v=>100*v/max;
  const comparator = base ? `<line class="benchmark" x1="${scale(base.metrics[key])}%"
      x2="${scale(base.metrics[key])}%" y1="0" y2="100%"/>` : "";
  const rows = run.samples.map((s,index)=>{
    let offset = 0;
    const bars = keys.map((k,i)=>{
      const value = phases ? s.phasesMs[k] : s[key];
      const bar = `<rect class="phase${i}" x="${scale(offset)}%" width="${scale(value)}%" y="4" height="14">
        <title>${phases?startupPhases[k][0]:profileMetrics[key][1]} · ${format(value)}</title></rect>`;
      offset += value;
      return bar;
    }).join("");
    const label = keys.map(k=>phases ? startupPhases[k][0]+" "+format(s.phasesMs[k]) : format(s[key])).join(", ");
    return `<button class="launch-row" id="launch-${index}" data-launch="${index}" aria-pressed="${selectedLaunch===index}"
      aria-label="Inspect launch ${index+1} · ${label}"><span>Launch ${index+1}</span>
      <svg role="img" aria-label="${label}" width="100%" height="22">${bars}${comparator}</svg>
      <strong>${format(s[key])}</strong></button>`;
  }).join("");
  const legend = phases ? `<div class="phase-key">${keys.map((k,i)=>
    `<div><span><i class="phase${i}"></i>${startupPhases[k][0]}</span>
      <strong>${format(phases[k])}</strong></div>`).join("")}</div>` : "";
  const selector = `<select id="chart-metric" aria-label="Chart metric">${Object.entries(profileMetrics)
    .filter(([k])=>k!=="installedBytes").map(([k,[,label]])=>
      `<option value="${k}" ${key===k?"selected":""}>${label}</option>`).join("")}</select>`;
  return `<section class="panel launch-chart">${head(phases?"Startup by phase":"By launch", selector)}
    ${rows}${legend}<div class="chart-caption">
    ${phases?"Median time per phase":key==="startupMs"?"Phase timing unavailable on this host":"Per launch · includes startup and exit"}
    ${base?`<span>Baseline · ${profileMetrics[key][0].toLowerCase()} ${format(base.metrics[key])}</span>`:""}
    </div></section>`;
}

function launchDetail(run) {
  const sample = run.samples[selectedLaunch];
  const metrics = Object.keys(profileMetrics).filter(k=>k!=="installedBytes").map(k=>
    `<span>${profileMetrics[k][1]} <strong>${esc(profileValue(k,sample[k]))}</strong></span>`);
  const phases = sample.phasesMs ? Object.entries(startupPhases).map(([k,[label]],i)=>
    `<div><span><i class="phase${i}"></i>${label}</span><strong>${esc(profileValue("startupMs",sample.phasesMs[k]))}</strong></div>`).join("") : "";
  return `<section class="panel launch-detail" aria-live="polite">
    ${head("Launch "+(selectedLaunch+1),jump("Inspector","Inspect project"))}
    <div class="launch-metrics">${metrics.join("")}</div>
    ${phases?`<div class="launch-phases">${phases}</div>`:""}</section>`;
}

function findings(run, base) {
  const tips = [];
  const phases = run.medianPhasesMs;
  const add = (title,body)=>tips.push(`<div><strong>${title}</strong> ${body}</div>`);
  const peak = Math.max(...run.samples.map(s=>s.startupMs));
  const median = run.metrics.startupMs;
  if (peak > median * 1.25 && peak - median >= 10) {
    const slowest = run.samples.findIndex(s=>s.startupMs===peak)+1;
    add(`Launch ${slowest} took ${profileValue("startupMs",peak-median)} longer than the median.`,
      "Repeat with more launches under similar system load before attributing the spike to code.");
  }
  if (phases) {
    const [key, value] = Object.entries(phases).sort((a,b)=>b[1]-a[1])[0];
    const [name, advice] = startupPhases[key];
    add(`${name} has the longest median at ${esc(profileValue("startupMs",value))}.`, advice);
  } else {
    const longest = run.samples.find(s=>s.elapsedMs===run.metrics.elapsedMs);
    if (longest.elapsedMs > longest.startupMs*2) {
      add("Most of the longest launch fell outside startup.", profileMetrics.elapsedMs[2]);
    } else {
      add("Start with window readiness.", profileMetrics.startupMs[2]);
    }
  }
  if (base) {
    const increases = Object.keys(profileMetrics).filter(k=>base.metrics[k]>0 && run.metrics[k]>base.metrics[k])
      .map(k=>[k,(run.metrics[k]/base.metrics[k]-1)*100]).sort((a,b)=>b[1]-a[1]);
    if (increases.length && increases[0][1] >= 5) {
      const [key,percent] = increases[0];
      add(`${profileMetrics[key][0]} rose ${percent.toFixed(1)}% against #${base.number}.`,profileMetrics[key][2]);
    }
  }
  return `<div class="profile-tips"><h2>What to investigate</h2>${tips.join("")}</div>`;
}

function profileReport() {
  const runs = state.profiles;
  const run = runs.find(r=>r.number===selectedRun) || runs[0];
  const matches = runs.filter(r=>r!==run && r.scripted===run.scripted && r.samples.length===run.samples.length);
  const base = baselineRun===undefined ? matches.find(r=>r.number<run.number) : matches.find(r=>r.number===baselineRun);
  const choices = (list,current)=>list.map(r=>{
    const time = new Date(r.started*1000).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit"});
    return `<option value="${r.number}" ${r===current?"selected":""}>#${r.number} · ${r.scripted?"Smoke":"Startup"} × ${r.samples.length} · ${esc(time)} · v${esc(r.version)}</option>`;
  }).join("");
  const header = `<div class="profile-history">
    <label>History<select id="profile-history">${choices(runs,run)}</select></label>
    <label>Baseline<select id="profile-base" ${matches.length?"":"disabled"}>
      <option value="0">${matches.length?"None":"No matching run"}</option>${choices(matches,base)}</select></label>
    <button data-action="export-profile" data-capture="${run.number}" ${state.running?"disabled":""}>Export JSON…</button></div>`;
  const samples = run.samples.map((s,i)=>[i+1,...["startupMs","cpuMs","elapsedMs","peakMemoryBytes"]
    .map(key=>esc(profileValue(key,s[key])))]);
  const metadata = `#${run.number} · v${esc(run.version)} · ${esc(date(run.started))} · ${esc(run.platform)} ${esc(run.architecture)} · ${esc(run.renderer)} · ${esc(run.releaseProfile)}`;
  return header+profileSummary(run,base)+launchChart(run,base)+launchDetail(run)+findings(run,base)+
    head("Launch samples",`<span>${metadata}</span>`)+table(["Launch","Startup","Host CPU","Elapsed","Peak RAM"],samples)+
    `<p>Startup ends at ${run.renderer==="native"?"widget readiness":"navigation completion, which may precede first paint"}.
      CPU and memory cover the host process only. Elapsed time includes the workload and exit.
      Release size comes from a separate build.</p>
    <p>History keeps up to 12 profiles per project until Studio closes. Compare the same workload and launch count.
      Export saves the selected profile and samples to a new file in a folder you choose.</p>`;
}

function performanceView(c) {
  const busy = state.running==="profile";
  const preset = profileTest ? "test-"+profileCount : profileCount==="3" ? "" : profileCount;
  const disabled = state.running ? "disabled" : "";
  const path = c.renderer==="native" ? "tests/smoke.json" : "tests/smoke.js";
  const header = `<div class="editor-top"><h1>Profiler</h1>
    <select id="profile-test" aria-label="Workload" ${disabled}>
      <option value="startup">Startup</option><option value="test" ${profileTest?"selected":""}>Project smoke test</option>
    </select><select id="profile-count" aria-label="Launch count" ${disabled}>
      ${["3","5","10"].map(n=>`<option value="${n}" ${profileCount===n?"selected":""}>${n} launches</option>`).join("")}
    </select>
    ${busy?button("stop","Stop profile","stop","","stop"):button("profile","Run profile…","play",preset,"primary")}</div>`;
  const note = busy ? `<p role="status">Building and measuring ${esc(c.name)} across ${profileCount} launches…${state.profiles.length?" Previous results remain below.":""}</p>` :
    profileTest ? `<p>Runs <code>${path}</code> once per launch with the app’s access.</p>` : "";
  const empty = `<div class="panel db-empty">${icon("Performance")}<h2>Measure ${esc(c.name)} on this computer</h2>
    <p>Run isolated launches to see startup time, CPU, memory and elapsed time. Studio also builds a temporary release to measure installed size.</p>
    <p>Run again after a change to compare results. History lasts until Studio closes.</p></div>`;
  return `<div class="profiler">${header}${note}${state.profiles.length?profileReport():busy?"":empty}</div>`;
}

document.addEventListener("change",event=>{
  const {id,value} = event.target;
  if (id==="profile-count") profileCount = value;
  else if (id==="profile-test") profileTest = value==="test";
  else if (id==="profile-history") {
    selectedLaunch = 0;
    selectedRun = Number(value);
    baselineRun = undefined;
  } else if (id==="profile-base") baselineRun = Number(value);
  else if (id==="chart-metric") chartMetric = value;
  else return;
  render();
});


document.addEventListener("click",event=>{
  const row = event.target.closest("[data-launch]");
  if (!row) return;
  selectedLaunch = Number(row.dataset.launch);
  render();
  $("#"+row.id).focus({preventScroll:true});
});
