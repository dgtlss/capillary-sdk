const check = (ok, detail) => { if (!ok) throw Error(detail); };
async function rejects(call, code) {
  const result = await call.then(() => "succeeded", e => e.code);
  check(result === code, "Expected " + code + ", got " + result);
}
const {invoke, batch} = capillary;
check(await invoke("read") === 0 && await invoke("enabled") === false, "Initial values");
check(await invoke("limit") === Number.MAX_SAFE_INTEGER, "Exact unsigned value");
await rejects(invoke("overflow"), "range");
await rejects(invoke("read", 1), "invalid_argument");
await rejects(invoke("private"), "forbidden");
await rejects(batch([["change", 42], ["private"]]), "forbidden");
check(await invoke("read") === 0, "Batch preflight must precede writes");
const [write, next] = await Promise.all([invoke("change", -9), invoke("read")]);
check(write === -9 && next === -9, "Read passed a pending write");
const group = await batch([["read"], ["change", 7], ["read"], ["enabled"], ["size"], ["overflow"]]);
check(group.map(r => r.value).join() === "-9,7,7,true,2," && group[5].error.code === "range", "Mixed batch");
const errors = await batch([["overflow"], ["overflow"]]);
check(errors.length === 2 && errors.every(r => !r.ok && r.error.code === "range"), "Repeated failure");
const read = capillary.reader(["read", "enabled", "size"]);
const values = await Promise.all([read("read"), read("enabled"), read("size")]);
check(values[0] === 7 && values[1] === true && values[2] === 2, "Typed reads");
const copies = await Promise.all(Array.from({length: 64}, () => read("read")));
check(copies.every(n => n === 7), "Repeated reads");
await invoke("change", Number.MIN_SAFE_INTEGER);
check(await invoke("read") === Number.MIN_SAFE_INTEGER, "Exact signed value");
await invoke("change", Number.MIN_SAFE_INTEGER - 1);
await rejects(invoke("read"), "range");
if (capillary.app.platform === "macos") {
  const host = window.webkit.messageHandlers.capillary;
  for (const id of [5, -1, 0.5, true, false, 64]) {
    check(JSON.parse(await host.postMessage(id)).error.code === "invalid_argument", "Invalid index " + id);
  }
  check(await host.postMessage(1) === true, "Typed native response");
}
return {values, copies: copies.length};
