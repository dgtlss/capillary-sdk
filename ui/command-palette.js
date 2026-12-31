globalThis.CapillaryCommandPalette = function CapillaryCommandPalette(host, options) {
  "use strict";
  const { label = "Commands", shortcut = "k" } = options;
  const palette = CapillaryUI.palette(options);
  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.className = "cui-button cui-launcher";
  launcher.setAttribute("aria-haspopup", "dialog");
  launcher.textContent = label;
  if (shortcut) {
    const hint = document.createElement("kbd");
    hint.className = "cui-hint";
    const mac = (globalThis.capillary?.app?.platform || document.documentElement.dataset.platform) === "macos";
    hint.textContent = (mac ? "⌘" : "Ctrl+") + shortcut.toUpperCase();
    launcher.setAttribute("aria-keyshortcuts", "Control+" + shortcut + " Meta+" + shortcut);
    launcher.append(hint);
  }
  launcher.onclick = palette.open;
  host.replaceChildren(launcher);
  return {
    open: palette.open,
    destroy() { palette.destroy(); launcher.remove(); },
  };
};
