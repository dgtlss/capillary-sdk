import {scope, router} from "./application.js";
const find = selector => document.querySelector(selector);
const showError = e => { find('[role="alert"]').textContent = e.message; };
const main = capillary.window.id === "main";
const services = scope({
  topic: () => capillary.signal("topic", main ? { "topic.set": (_, text) => text } : {}),
  votes: () => capillary.signal("votes", main ? {
    increment: votes => ({ ...votes, count: votes.count + 1 }),
  } : {}),
  display: get => ({dispose: get("topic").subscribe(text => {
    find("output").textContent = text;
  }, showError)}),
});
services.get("display");
const votes = services.get("votes");
votes.subscribe(({ prompt, count }) => {
  find("#prompt").textContent = prompt;
  find("#count").textContent = count;
}, showError);
if (main) {
  const vote = find("#vote");
  vote.hidden = false;
  vote.onclick = () => votes.increment().catch(showError);
  const form = find("form"), input = find("input");
  find("nav").hidden = false;
  const routes = router({
    live() { form.hidden = true; find("section").hidden = false; },
    draft() { form.hidden = false; find("section").hidden = true; input.focus(); },
  }, "live");
  for (const button of document.querySelectorAll("nav button"))
    button.onclick = () => routes.navigate(button.id);
  capillary.debug?.track("draft", {
    snapshot: () => input.value, restore(value) { input.value = value; },
  });
  input.oninput = () => capillary.debug?.capture("draft");
  form.onsubmit = async event => {
    event.preventDefault();
    try {
      await services.get("topic")["topic.set"](input.value);
      routes.navigate("live");
    } catch (error) { showError(error); }
  };
  addEventListener("pagehide", routes.dispose, {once:true});
}
addEventListener("pagehide", services.dispose, {once:true});
