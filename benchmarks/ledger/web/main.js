"use strict";

const { read, sum, masked, report } = window.ledger ?? (window.capillary ? {
  read: () => capillary.invoke("read"),
  masked: query => capillary.invoke("sum", query),
  sum: query => capillary.invoke("sum", query),
  report: result => capillary.invoke("report", result),
} : {
  read: () => __TAURI__.core.invoke("read"),
  masked: query => __TAURI__.core.invoke("masked", query),
  sum: query => __TAURI__.core.invoke("sum", query),
  report: result => __TAURI__.core.invoke("report", { result }),
});

const output = document.querySelector("output");
const rows = 1_000_000;

async function checkRead() {
  if (await read() !== rows) throw new Error("Wrong row count");
}

async function checkSum([category, first, end, expected], scan = sum) {
  const value = await scan({ category, first, end });
  if (value !== expected) {
    throw new Error(`Category ${category} days [${first}, ${end}) expected ${expected}, got ${value}`);
  }
}

async function sample() {
  await checkRead();
  const readyEpochMs = Date.now();
  output.value = rows.toLocaleString();

  const calls = 1000;
  for (let i = 0; i < 50; i++) await checkRead();
  const start = performance.now();
  for (let i = 0; i < calls; i++) await checkRead();
  const elapsedMs = performance.now() - start;

  // Check both endpoints, empty and full intervals before timing.
  for (const query of boundaries) await checkSum(query);
  for (let i = 0; i < 24; i++) await checkSum(queries[i % queries.length]);
  const queryCalls = 96;
  const queryStart = performance.now();
  for (let i = 0; i < queryCalls; i++) await checkSum(queries[i % queries.length]);
  const queryElapsedMs = performance.now() - queryStart;
  // Second pass compares masked implementations in all three languages.
  for (const query of boundaries) await checkSum(query, masked);
  for (let i = 0; i < 24; i++) await checkSum(queries[i % queries.length], masked);
  const maskedStart = performance.now();
  for (let i = 0; i < queryCalls; i++) await checkSum(queries[i % queries.length], masked);
  const maskedElapsedMs = performance.now() - maskedStart;

  const sustainedCalls = 3000;
  const later = performance.now();
  for (let i = 0; i < sustainedCalls; i++) await checkRead();
  const sustainedMs = performance.now() - later;
  await report(JSON.stringify({ readyEpochMs, calls, elapsedMs, rows, queryCalls, queryElapsedMs,
    maskedElapsedMs, sustainedCalls, sustainedMs }));
}

sample().catch(error => {
  output.value = error.message;
  return report(JSON.stringify({ error: String(error) }));
});
