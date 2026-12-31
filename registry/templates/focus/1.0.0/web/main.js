const toggle = document.querySelector("#toggle");
const timer = document.querySelector("[role=timer]");
const statusLine = document.querySelector("[role=status]");
const progress = document.querySelector("progress");
const duration = progress.max;
let remaining = duration;
let deadline;
let interval;

function render() {
  const seconds = Math.ceil(remaining / 1000);
  timer.textContent = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
  progress.value = duration - remaining;
  statusLine.textContent = interval ? "In progress" : !remaining ? "Session complete"
    : remaining < duration ? "Paused" : "Focus session";
  toggle.textContent = interval ? "Pause" : remaining && remaining < duration ? "Resume" : "Start";
}

function stop() {
  clearInterval(interval);
  interval = undefined;
}

function tick() {
  remaining = Math.max(0, Math.min(duration, deadline - Date.now()));
  if (!remaining) stop();
  render();
}

toggle.onclick = () => {
  if (interval) {
    stop();
    tick();
  } else {
    deadline = Date.now() + (remaining || duration);
    interval = setInterval(tick, 200);
    tick();
  }
};

function reset() {
  stop();
  remaining = duration;
  render();
}
document.querySelector("#reset").onclick = reset;
capillary.on("reset", reset);
