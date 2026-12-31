globalThis.CapillaryTextarea = function CapillaryTextarea(host, options) {
  "use strict";
  const area = host.ownerDocument.createElement("textarea");
  area.className = "cui-textarea";
  area.rows = options.rows ?? 4;
  for (const key of ["minLength", "maxLength", "readOnly", "placeholder", "autocomplete"]) {
    if (options[key] !== undefined) area[key] = options[key];
  }
  area.defaultValue = options.value ?? "";
  return CapillaryField(host, area, options);
};
