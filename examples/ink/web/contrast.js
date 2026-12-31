const $ = selector => document.querySelector(selector);
const foreground = $("#foreground");
const background = $("#background");
function show({ colours, ratio, pair, ...checks }) {
  for (const field of [foreground, background]) {
    field.replaceChildren(...colours.map((hex, i) => new Option(hex, i)));
    field.value = pair[field.id];
  }
  $(".proof").style.color = colours[pair.foreground];
  $(".proof").style.backgroundColor = colours[pair.background];
  $("#ratio").value = ratio.toFixed(2) + " : 1";
  for (const name of ["normal", "large", "enhanced"]) {
    const label = $("#" + name);
    label.textContent = checks[name] ? "Pass" : "Fail";
    label.classList.toggle("pass", checks[name]);
  }
  document.body.dataset.ready = "true";
}
function failure(error) { $("[role=alert]").textContent = error.message; }
function compare() {
  capillary.invoke("contrast.set", { foreground: Number(foreground.value), background: Number(background.value) })
    .then(show).catch(failure);
}
foreground.onchange = background.onchange = compare;
$("#swap").onclick = () => {
  [foreground.value, background.value] = [background.value, foreground.value];
  compare();
};
capillary.on("contrast.changed", show);
capillary.invoke("contrast.read").then(show).catch(failure);
