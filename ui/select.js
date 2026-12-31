globalThis.CapillarySelect = function CapillarySelect(host, options) {
  "use strict";
  const select = host.ownerDocument.createElement("select");
  select.className = "cui-select";
  const values = new Set();
  function append(value, label, disabled) {
    if (values.has(value)) throw new Error("Select choices need unique values.");
    values.add(value);
    const option = host.ownerDocument.createElement("option");
    option.value = value;
    option.textContent = label;
    option.disabled = !!disabled;
    option.defaultSelected = value === options.value;
    select.append(option);
  }
  if (options.placeholder !== undefined) append("", options.placeholder, false);
  for (const item of options.items) {
    if (typeof item === "string") append(item, item);
    else append(item.value, item.label, item.disabled);
  }
  if (options.value !== undefined && !values.has(options.value)) throw new Error("Unknown initial selection.");
  const field = CapillaryField(host, select, options);
  const set = field.set;
  field.set = value => {
    if (!values.has(value)) throw new RangeError("Unknown selection.");
    set(value);
  };
  return field;
};
