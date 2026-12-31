// Runs in a real embedded webview. Use with the counter.
const refuse = (condition, message) => { if (condition) throw new Error(message); };
const malicious = document.createElement("script");
malicious.textContent = "globalThis.__inlineRan = true;";
document.body.append(malicious);
refuse(window.__inlineRan, "CSP allowed an inline script");
const original = location.href;
const link = document.createElement("a");
link.href = new URL("main.js", location.href).href;
link.click();
await new Promise(resolve => setTimeout(resolve, 60));
refuse(location.href !== original, "Unexpected navigation");
const file = await fetch("main.js");
refuse(!file.ok || !(await file.text()).includes("capillary"), "Local asset unavailable");
const forbidden = await fetch(new URL("%2e%2e/bridge.js", location.href)).then(r => r.ok, () => false);
refuse(forbidden, "An asset escaped the web root");
refuse(await capillary.invoke("cap.window.title", "x").then(() => true, error => error.code !== "forbidden"), "Title grant bypassed");
if (capillary.app.platform === "windows") {
  window.chrome.webview.postMessage({ line: "change\n1" });
} else {
  const raw = await window.webkit.messageHandlers.capillary.postMessage("forged\nchange\n1");
  refuse(JSON.parse(raw).ok, "Malformed host message succeeded");
}
const replies = await Promise.all(Array.from({ length: 32 }, () => capillary.invoke("read")));
refuse(replies.some(x => x !== 0), "Concurrent reads disagreed");
const denied = await capillary.batch([["change", 1], ["missing"]]).then(() => false, e => e.code === "forbidden");
refuse(!denied, "Unauthorized batch was accepted");
const mixed = await capillary.batch([["read"], ["change", 1], ["change", 3], ["read"]]);
refuse(mixed[0].value !== 0 || mixed[1].value !== 1 || mixed[2].error?.code !== "invalid_argument" ||
       mixed[3].value !== 1, "Batch preflight or error positions changed");
const ordered = await capillary.batch([["read"], ["reset"], ["reset"], ["read"]]);
refuse(ordered.map(item => item.value).join() !== "1,0,0,0", "Out-of-order batch");
return { localAsset: true, inlineBlocked: true, navigationBlocked: true, concurrentReads: replies.length };
