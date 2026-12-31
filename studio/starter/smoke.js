const page = document.querySelector(".app-page");
if (!page.querySelector("[data-block]")) throw Error("Page did not load");
const plus = page.querySelector(".increment");
if (plus) {
  const output = plus.parentElement.querySelector("output");
  const initial = Number(output.value);
  plus.click();
  if (Number(output.value) !== initial + 1) throw Error("Counter did not advance");
}
const form = page.querySelector("form");
if (form) {
  const count = page.querySelectorAll("li").length;
  form.querySelector("input").value = "Test item";
  form.querySelector("button").click();
  if (page.querySelectorAll("li").length !== count + 1) throw Error("Checklist did not update");
}
return {blocks:page.querySelectorAll("[data-block]").length};
