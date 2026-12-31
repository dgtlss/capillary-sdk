"use strict";
const script = document.querySelector("#script");
const speed = document.querySelector("#speed");
const time = document.querySelector("#time");
const words = document.querySelector("#words");
const copy = document.querySelector("#copy");
const error = document.querySelector("[role=alert]");
let revision = 0, timer, reset;

function report(cause) {
  error.textContent = cause.message;
  error.hidden = false;
}

async function measure(version) {
  try {
    const draft = { text: script.value, wpm: Number(speed.value) };
    const result = await capillary.invoke("measure", draft);
    if (version !== revision) return;
    time.textContent = Math.floor(result.seconds / 60) + ":" + String(result.seconds % 60).padStart(2, "0");
    words.textContent = result.words + (result.words === 1 ? " word" : " words");
    copy.disabled = result.words === 0;
    error.hidden = true;
  } catch (cause) {
    if (version !== revision) return;
    time.textContent = "—";
    words.textContent = "Unavailable";
    report(cause);
  }
}

function changed() {
  const version = ++revision;
  clearTimeout(timer);
  clearTimeout(reset);
  copy.disabled = true;
  copy.textContent = "Copy time";
  timer = setTimeout(() => measure(version), 120);
}

async function copyTime() {
  if (copy.disabled) return;
  const version = revision;
  try {
    await capillary.clipboard.writeText(time.textContent);
    if (version !== revision) return;
    error.hidden = true;
    copy.textContent = "Copied";
    clearTimeout(reset);
    reset = setTimeout(() => { copy.textContent = "Copy time"; }, 1400);
  } catch (cause) { report(cause); }
}

script.oninput = speed.onchange = changed;
copy.onclick = copyTime;
capillary.on("copyTime", copyTime);
capillary.on("clear", async () => {
  if (!script.value) return;
  const version = revision;
  try {
    const clear = await capillary.dialog.confirm(
      "Clear this script?", "This removes the entire text and cannot be undone.", "Clear Script"
    );
    if (clear && version === revision) {
      script.value = "";
      changed();
    }
    script.focus();
  } catch (cause) { report(cause); }
});
capillary.invoke("draft.read").then(draft => {
  script.value = draft.text;
  speed.value = String(draft.wpm);
  script.disabled = speed.disabled = false;
  script.focus();
  return measure(revision);
}).catch(report);
