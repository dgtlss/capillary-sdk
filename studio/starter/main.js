"use strict";

const design = JSON.parse(document.getElementById("design").textContent);
const page = mountPage(document.querySelector("main"), design);
for (const region of ["toolbar", "sidebar", "settings"]) {
  for (const control of design.window[region]) {
    capillary.on(control.id, value => {
      page.control(control, value);
      console.info("Control", control.id, control.kind);
    });
  }
}
console.info("Page ready", design.window.id);
