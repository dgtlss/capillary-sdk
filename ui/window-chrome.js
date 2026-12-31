globalThis.CapillaryWindowChrome = function CapillaryWindowChrome(host, options) {
  "use strict";
  const { title, controls = globalThis.capillary?.window, onError } = options;
  const bar = document.createElement("div");
  bar.className = "cui-chrome";
  const text = document.createElement("strong");
  text.title = text.textContent = title;
  const group = document.createElement("div");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Window controls");
  const error = document.createElement("div");
  error.setAttribute("role", "alert");
  error.className = "cui-error";
  let destroyed = false;
  async function run(action) {
    error.textContent = "";
    try {
      await action();
    } catch (reason) {
      if (destroyed) return;
      error.textContent = reason?.message || "Window action failed.";
      onError?.(reason);
    }
  }
  const labels = { minimize: "Minimize", zoom: "Zoom or restore", close: "Close window" };
  const mac = (globalThis.capillary?.app?.platform || document.documentElement.dataset.platform) === "macos";
  for (const name of mac ? ["close", "minimize", "zoom"] : ["minimize", "zoom", "close"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cui-window-" + name;
    button.title = labels[name];
    button.setAttribute("aria-label", labels[name]);
    button.disabled = typeof controls?.[name] !== "function";
    button.onclick = () => run(() => controls[name]());
    group.append(button);
  }
  if (mac) bar.append(group, text);
  else bar.append(text, group);
  if (typeof controls?.zoom === "function") text.ondblclick = () => run(() => controls.zoom());
  host.replaceChildren(bar, error);
  return {
    async setTitle(next) {
      text.title = text.textContent = next;
      if (controls?.setTitle) await run(() => controls.setTitle(next));
    },
    destroy() { destroyed = true; bar.remove(); error.remove(); },
  };
};
