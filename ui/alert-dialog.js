(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryAlertDialog = function CapillaryAlertDialog(host, options) {
    const { title, label = title, description, confirm = "Confirm", cancel = "Cancel",
      danger = false, onConfirm, onCancel } = options;
    const id = "cui-alert-dialog-" + ++sequence;
    const events = new AbortController();
    const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: events.signal });
    function element(tag, className, text = "") {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      if (tag === "button") node.type = "button";
      return node;
    }

    const trigger = element("button", "cui-button cui-alert-dialog", label);
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", id);
    const panel = element("dialog", "cui-dialog cui-alert-dialog-panel");
    panel.id = id;
    panel.setAttribute("aria-labelledby", id + "-title");
    const heading = element("h2", "cui-title", title);
    heading.id = id + "-title";
    panel.setAttribute("role", "alertdialog");
    const message = element("p", "cui-description", description);
    message.id = id + "-description";
    panel.setAttribute("aria-describedby", message.id);
    const actions = element("div", "cui-actions");
    const back = element("button", "cui-button", cancel);
    back.autofocus = true;
    const accept = element("button", "cui-button " + (danger ? "cui-danger" : "cui-primary"), confirm);
    listen(back, "click", () => close());
    listen(accept, "click", () => close(true));
    actions.append(back, accept);
    panel.append(heading, message, actions);
    host.replaceChildren(trigger, panel);

    function open() {
      if (events.signal.aborted || panel.open || !panel.isConnected) return;
      if (document.activeElement === document.body) trigger.focus({ preventScroll: true });
      panel.showModal();
    }
    function close(confirmed = false) {
      if (!panel.open) return;
      panel.close();
      if (confirmed) onConfirm?.();
      else onCancel?.();
    }
    listen(trigger, "click", () => {
      trigger.focus({ preventScroll: true });
      open();
    });
    listen(panel, "cancel", event => {
      event.preventDefault();
      close();
    });

    return {
      trigger, open, close: () => close(),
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
