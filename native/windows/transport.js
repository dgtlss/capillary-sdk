// Runs inside the host's installer, before the SDK. WebView2 uses one-way
// messages. Associate each reply with a request in this document only.
if (window !== window.top || location.origin !== "https://capillary.invalid") return;
const channel = window.chrome.webview;
const documentId = crypto.randomUUID();
const pending = new Map();
let sequence = 0;
channel.addEventListener("message", ({ data }) => {
  if (typeof data?.event === "string") {
    globalThis.__capillaryDeliver(data.event, data.json);
    return;
  }
  if (data?.documentId !== documentId) return;
  const resolve = pending.get(data.id);
  if (!resolve) return;
  pending.delete(data.id);
  resolve(data.reply);
});
metadata.transport = {
  postMessage(line) {
    if (pending.size >= 64) {
      return Promise.resolve('{"ok":false,"error":{"code":"busy","message":"Too many pending commands."}}');
    }
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, resolve);
      try { channel.postMessage({ id, documentId, line }); }
      catch (error) { pending.delete(id); reject(error); }
    });
  },
};
