const count = document.querySelector("output");
const error = document.querySelector("[role=alert]");
const more = document.querySelector("#more");
const less = document.querySelector("#less");
const reset = document.querySelector("#reset");

function render(value) {
  count.value = String(value);
  more.disabled = value === 999999;
  less.disabled = value === -999999;
  reset.disabled = value === 0;
}

async function run(name, value) {
  error.textContent = "";
  try {
    render(await capillary.invoke(name, value));
  } catch (cause) {
    error.textContent = cause.message;
  }
}

capillary.on("changed", render);
less.onclick = () => run("change", -1);
more.onclick = () => run("change", 1);
reset.onclick = () => run("reset");
run("read");
