"use strict";

const { read, increment, report } = window.counter ?? (window.capillary ? {
  read: () => capillary.invoke("read"),
  increment: () => capillary.invoke("increment"),
  report: result => capillary.invoke("report", result),
} : {
  read: () => __TAURI__.core.invoke("read"),
  increment: () => __TAURI__.core.invoke("increment"),
  report: result => __TAURI__.core.invoke("report", { result }),
});

const output = document.querySelector("output");
const button = document.querySelector("button");

async function sample() {
  const value = await read();
  if (value !== 0) throw new Error("Unexpected initial count");
  const readyEpochMs = Date.now();
  output.value = String(value);

  const calls = 1000;
  for (let i = 0; i < 50; i++) {
    if (await read() !== 0) throw new Error("Warmup failed");
  }
  const start = performance.now();
  for (let i = 0; i < calls; i++) {
    if (await read() !== 0) throw new Error("Unexpected count");
  }
  const elapsedMs = performance.now() - start;
  if (await increment() !== 1 || await read() !== 1) throw new Error("Increment failed");
  output.value = "1";
  button.onclick = async () => { output.value = String(await increment()); };
  button.disabled = false;
  const sustainedCalls = 3000;
  const later = performance.now();
  for (let i = 0; i < sustainedCalls; i++) {
    if (await read() !== 1) throw new Error("Unexpected updated count");
  }
  const sustainedMs = performance.now() - later;
  await report(JSON.stringify({ readyEpochMs, calls, elapsedMs, sustainedCalls, sustainedMs }));
}

sample().catch(error => {
  output.value = error.message;
  return report(JSON.stringify({ error: String(error) }));
});
