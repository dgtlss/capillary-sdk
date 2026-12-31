// Optional theme utilities. The same tokens power both runtime and exported themes.
(() => {
  "use strict";
  const platforms = {
    macos: [30, 8, "-apple-system, system-ui, sans-serif"],
    windows: [32, 4, '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif'],
    linux: [34, 6, "Cantarell, Ubuntu, system-ui, sans-serif"],
    generic: [32, 6, "system-ui, sans-serif"],
  };
  const densities = { compact: -1, standard: 0, comfortable: 1 };

  function luminance(rgb) {
    const [r, g, b] = rgb.map(channel => {
      const c = channel / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
  }
  // Accent is also used for small text. Adjust against the stock panel backgrounds.
  function accentFor(hex, dark) {
    const rgb = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16));
    const background = luminance(dark ? [43, 44, 51] : [245, 246, 248]);
    for (let i = 0; i <= 100; i++) {
      const color = rgb.map(c => Math.round(c + ((dark ? 255 : 0) - c) * i / 100));
      const ratio = (luminance(color) + .05) / (background + .05);
      if (dark ? ratio >= 4.5 : ratio <= 1 / 4.5) {
        return "#" + color.map(c => c.toString(16).padStart(2, "0")).join("");
      }
    }
  }
  function tokens({ platform = "generic", density = "standard", radius, accent, fontSize = 14 } = {}) {
    if (!Object.hasOwn(platforms, platform) || !Object.hasOwn(densities, density)) {
      throw new RangeError("Unknown platform or density.");
    }
    const [height, corners, family] = platforms[platform];
    const scale = densities[density];
    radius ??= corners;
    if (!Number.isInteger(radius) || radius < 0 || radius > 24 ||
        !Number.isInteger(fontSize) || fontSize < 12 || fontSize > 22) {
      throw new RangeError("Expected radius 0–24 and font size 12–22.");
    }
    const values = {
      "--cui-height": Math.max(height + scale * 4, fontSize + 12) + "px",
      "--cui-space": (8 + scale * 2) + "px",
      "--cui-radius": radius + "px",
      "--cui-font-size": fontSize + "px",
      "--cui-font": family,
      "font-size": "var(--cui-font-size)",
      "font-family": "var(--cui-font)",
    };
    if (accent !== undefined) {
      if (typeof accent !== "string" || !/^#[0-9a-f]{6}$/i.test(accent)) throw new TypeError("Expected #rrggbb.");
      values["--cui-accent"] = "light-dark(" + accentFor(accent, false) + ", " + accentFor(accent, true) + ")";
      values["--cui-on-accent"] = "light-dark(#fff, #101114)";
      values["--cui-selection"] = "color-mix(in srgb, var(--cui-accent) 15%, var(--cui-bg))";
    }
    return values;
  }

  const applied = new WeakMap();
  function reset(root = document.documentElement) {
    const previous = applied.get(root);
    if (!previous) return;
    for (const [key, value, priority] of previous) root.style.setProperty(key, value, priority);
    applied.delete(root);
  }
  function apply(options = {}, root = document.documentElement) {
    const { mode = "system", platform = globalThis.capillary?.app?.platform || "generic" } = options;
    if (!["light", "dark", "system"].includes(mode)) throw new RangeError("Unknown theme mode.");
    const values = tokens({ ...options, platform });
    reset(root);
    CapillaryUI.theme(mode, platform, root);
    applied.set(root, Object.keys(values).map(key => [key, root.style.getPropertyValue(key), root.style.getPropertyPriority(key)]));
    for (const [key, value] of Object.entries(values)) root.style.setProperty(key, value);
  }
  function css(options = {}) {
    const declarations = Object.entries(tokens(options)).map(([key, value]) => "  " + key + ": " + value + ";");
    return [".cui[data-theme][data-platform] {", ...declarations, "}", ""].join("\n");
  }
  globalThis.CapillaryTheme = Object.freeze({ apply, reset, tokens, css });
})();
