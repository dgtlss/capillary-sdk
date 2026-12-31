globalThis.CapillaryTimeline = function CapillaryTimeline(host, options) {
  "use strict";
  options ??= {};
  const doc = host.ownerDocument;
  const element = doc.createElement("div");
  element.className = "cui-timeline";
  const list = doc.createElement("ol");
  list.setAttribute("role", "list");
  list.setAttribute("aria-label", options.label ?? "Activity");
  list.tabIndex = -1;
  const empty = doc.createElement("div");
  empty.textContent = options.empty ?? "No activity yet";
  const status = doc.createElement("span");
  status.className = "cui-sr-only";
  status.setAttribute("role", "status");
  element.append(list, empty, status);

  function row({ title, time, dateTime, description, detail }) {
    const item = doc.createElement("li");
    const header = doc.createElement("div");
    const name = doc.createElement("strong");
    name.textContent = title;
    header.append(name);
    if (time) {
      const stamp = doc.createElement(dateTime ? "time" : "span");
      if (dateTime) stamp.dateTime = dateTime;
      stamp.textContent = time;
      header.append(stamp);
    }
    item.append(header);
    if (description) {
      const body = doc.createElement("div");
      body.textContent = description;
      item.append(body);
    }
    if (detail) {
      const details = doc.createElement("details");
      const summary = doc.createElement("summary");
      summary.textContent = "Details";
      summary.setAttribute("aria-label", "Details for " + title);
      details.append(summary, String(detail));
      item.append(details);
    }
    return item;
  }

  function set(items) {
    const focused = list.contains(doc.activeElement);
    list.replaceChildren(...items.map(row));
    empty.hidden = items.length > 0;
    status.textContent = "";
    if (focused) list.focus();
  }
  function append(item) {
    list.append(row(item));
    empty.hidden = true;
    status.textContent = [item.title, item.time, item.description].filter(Boolean).join(" — ");
  }
  set(options.items ?? []);
  host.replaceChildren(element);
  return { element, set, append, destroy() { element.remove(); } };
};
