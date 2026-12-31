for (const form of document.forms) {
  const input = form.querySelector("input");
  const button = form.querySelector("button");
  const progress = form.querySelector("progress");
  const status = form.querySelector("output");
  let task;
  form.onsubmit = async event => {
    event.preventDefault();
    if (task) return task.cancel();
    input.disabled = true;
    button.textContent = "Cancel";
    status.value = "Counting…";
    progress.value = 0;
    try {
      task = capillary.compute("primes", input.valueAsNumber, {
        onProgress(percent) { progress.value = percent; },
      });
      const count = await task;
      status.value = count.toLocaleString() + " primes";
    } catch (error) {
      status.value = error.message;
    } finally {
      task = undefined;
      input.disabled = false;
      button.textContent = "Run";
    }
  };
}

document.querySelector("#ping").onclick = async () => {
  const start = performance.now();
  const result = await capillary.invoke("ping");
  document.querySelector("#latency").value = result + " in " + Math.round(performance.now() - start) + " ms";
};
