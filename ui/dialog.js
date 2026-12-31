(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryDialog = function CapillaryDialog(host, options) {
    const { title, label = title, content, dismiss = "Close" } = options;
    const id = "cui-dialog-" + ++sequence;
    const events = new AbortController();
    const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: events.signal });
    function element(tag, className, text = "") {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      if (tag === "button") node.type = "button";
      return node;
    }

    const trigger = element("button", "cui-button cui-dialog", label);
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", id);
    const panel = element("dialog", "cui-dialog cui-dialog-panel");
    panel.id = id;
    panel.setAttribute("aria-labelledby", id + "-title");
    const heading = element("h2", "cui-title", title);
    heading.id = id + "-title";
    const body = element("div", "cui-dialog-content");
    body.append(content);
    if (typeof content === "string") {
      body.id = id + "-description";
      panel.setAttribute("aria-describedby", body.id);
    }
    const actions = element("div", "cui-actions");
    const done = element("button", "cui-button cui-primary", dismiss);
    listen(done, "click", close);
    actions.append(done);
    panel.append(heading, body, actions);
    host.replaceChildren(trigger, panel);

    function open() {
      if (events.signal.aborted || panel.open || !panel.isConnected) return;
      if (document.activeElement === document.body) trigger.focus({ preventScroll: true });
      panel.showModal();
    }
    function close() {
      if (!panel.open) return;
      panel.close();
    }
    listen(trigger, "click", () => {
      trigger.focus({ preventScroll: true });
      open();
    });
    listen(panel, "cancel", event => {
      event.preventDefault();
      close();
    });
    // Only dismiss when the entire gesture was on the backdrop.
    function outside(event) {
      if (event.target !== panel) return false;
      const rect = panel.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom;
    }
    let backdrop = false;
    listen(panel, "pointerdown", event => { backdrop = !event.button && outside(event); });
    listen(panel, "click", event => {
      if (backdrop && outside(event)) close();
      backdrop = false;
    });

    return {
      trigger, open, close,
      get isOpen() { return panel.open; },
      destroy() {
        events.abort();
        panel.close();
        panel.remove();
        trigger.remove();
      },
    };
  };
})();
