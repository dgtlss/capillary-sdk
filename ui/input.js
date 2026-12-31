globalThis.CapillaryInput = function CapillaryInput(host, options) {
  "use strict";
  const input = host.ownerDocument.createElement("input");
  const { type = "text", value = "" } = options;
  if (!["text", "search", "email", "password", "tel", "url", "number", "date", "time", "datetime-local"].includes(type)) {
    throw new TypeError("Unsupported input type.");
  }
  input.type = type;
  input.className = "cui-text-input";
  for (const key of ["min", "max", "step", "minLength", "maxLength", "pattern", "readOnly", "placeholder", "inputMode", "autocomplete"]) {
    if (options[key] !== undefined) input[key] = options[key];
  }
  input.defaultValue = value;
  return CapillaryField(host, input, options);
};
