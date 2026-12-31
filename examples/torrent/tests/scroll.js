// A visible webview is required for animation frames on macOS.
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
const next = () => new Promise(requestAnimationFrame);
for(let i=0; i<100 && !document.body.dataset.loaded; i++) await wait(20);
document.querySelector("#sources button:nth-child(2)").click();
await wait(400);
const view = document.querySelector(".cap-grid-view");
if (document.hidden || view?.getAttribute("aria-rowcount")!=="10000001") throw Error("Run in a visible 10M grid");
const timestamps = [];
let missing = 0, maxRows = 0;
for(let i=0;i<201;i++){
  const time = await next();
  if (i>=20) {
    timestamps.push(time);
    const rows = document.querySelectorAll(".cap-grid-row");
    maxRows = Math.max(maxRows, rows.length);
    if (!rows.length || [...rows].some(row=>!row.firstChild.textContent)) missing++;
  }
  view.scrollTop += 105;
}
const intervals = timestamps.slice(1).map((t,i)=>t-timestamps[i]).sort((a,b)=>a-b);
if (maxRows>80 || view.scrollTop < 20000) throw Error("Grid didn't scroll correctly");
return {frames:intervals.length, fps:180000/(timestamps[180]-timestamps[0]), p95Ms:intervals[170], maxRows, missing};
