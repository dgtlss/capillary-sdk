const count = document.querySelector("output");
const error = document.querySelector("[role=alert]");
const marks = document.querySelector("ol");
const add = document.querySelector("#add");
const undo = document.querySelector("#undo");
const reset = document.querySelector("#reset");

for (let i = 0; i < 12; i++) marks.append(document.createElement("li"));

function render(value) {
  count.value = String(value);
  Array.from(marks.children).forEach((mark, i) => mark.classList.toggle("filled", i < value));
  add.disabled = value === 12;
  add.textContent = value === 12 ? "Complete" : "Add one";
  undo.disabled = reset.disabled = value === 0;
}

async function run(command) {
  error.textContent = "";
  try {
    render(await capillary.invoke(command, command === "add" ? 1 : null));
  } catch (cause) {
    error.textContent = cause.message;
  }
}

capillary.on("changed", render);
for (const button of [add, undo, reset]) button.onclick = () => run(button.id);
run("read");
