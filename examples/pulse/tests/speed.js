const topic = capillary.signal("topic");
await topic.ready;
let total = 0;
const reads = 1000000, start = performance.now();
for (let i=0;i<reads;i++) total += topic.value.length;
const us = (performance.now()-start)*1000/reads;
if (total!==reads*"Planning".length) throw Error("Signal read failed");
topic.dispose();
const calls = Array.from({length:32},()=>["topic.read"]);
let begin;
for (let i=-20;i<200;i++){
  if (!i) begin=performance.now();
  const replies = await capillary.batch(calls);
  if (replies.length!==32 || replies.some(r=>!r.ok || r.value!=="Planning")) throw Error("Invalid batch");
}
return {reads,signalUs:us,batchUs:(performance.now()-begin)*1000/(200*32)};
