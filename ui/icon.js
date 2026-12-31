(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryIcon = function CapillaryIcon(host, options) {
    const doc = host.ownerDocument;
    function svg(tag, attributes) {
      const node = doc.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      return node;
    }
    const element = svg("svg", { class: "cui-icon", viewBox: "0 0 24 24", focusable: "false" });
    function source(src) {
      if (typeof src !== "string") throw new TypeError("Expected an SVG URL.");
      // Vite can inline small assets. Keep them in the browser's image context.
      if (/^data:image\/svg\+xml(?:;charset=utf-8)?(?:;base64)?,/i.test(src)) return src;
      const page = new URL(doc.URL);
      const url = new URL(src, doc.baseURI);
      if (!["http:", "https:", "file:", "capillary:"].includes(url.protocol) ||
          url.protocol !== page.protocol || url.host !== page.host || url.username || url.password ||
          !/\.svg$/i.test(url.pathname)) {
        throw new TypeError("Expected a local SVG URL.");
      }
      return url.href;
    }

    function set({ path, src, label, size = 24 }) {
      if (!Number.isFinite(size) || size <= 0) throw new RangeError("Expected a positive icon size.");
      if ((src === undefined) === (path === undefined)) throw new TypeError("Provide either src or path.");
      if (path !== undefined) {
        if (typeof path !== "string" || !/^\s*[Mm][MmZzLlHhVvCcSsQqTtAa0-9eE.,+\s-]+$/.test(path)) {
          throw new TypeError("Expected SVG path data.");
        }
        element.replaceChildren(svg("path", { d: path, stroke: "currentColor", fill: "none",
          "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      } else {
        // Image mode disables scripts. An alpha mask lets the icon inherit text colour.
        const href = source(src);
        const id = "cui-icon-mask-" + ++sequence;
        const mask = svg("mask", { id, "mask-type": "alpha" });
        mask.append(svg("image", { href, width: 24, height: 24 }));
        element.replaceChildren(mask, svg("rect", { width: 24, height: 24, fill: "currentColor", mask: "url(#" + id + ")" }));
      }
      element.setAttribute("width", size);
      element.setAttribute("height", size);
      if (label?.trim()) {
        element.removeAttribute("aria-hidden");
        element.setAttribute("role", "img");
        element.setAttribute("aria-label", label);
      } else {
        element.setAttribute("aria-hidden", "true");
        element.removeAttribute("role");
        element.removeAttribute("aria-label");
      }
    }
    set(options);
    host.replaceChildren(element);
    return { element, set, destroy() { element.remove(); } };
  };
})();
