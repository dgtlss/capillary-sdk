import { createSignal, onCleanup, onMount } from "solid-js";
import { render } from "solid-js/web";

function Counter() {
  const [count, setCount] = createSignal(null);
  const [error, setError] = createSignal("");

  async function run(command, value) {
    setError("");
    try {
      setCount(await capillary.invoke(command, value));
    } catch (cause) {
      setError(cause.message);
    }
  }

  onMount(() => {
    onCleanup(capillary.on("changed", setCount));
    run("read");
  });

  return <>
    <div class="stepper">
      <button id="less" aria-label="Decrease" disabled={count() === null || count() === -999999}
        onClick={() => run("change", -1)}>−</button>
      <output aria-label="Count">{count() ?? 0}</output>
      <button id="more" aria-label="Increase" disabled={count() === null || count() === 999999}
        onClick={() => run("change", 1)}>+</button>
    </div>
    <button id="reset" disabled={!count()} onClick={() => run("reset")}>Reset</button>
    <p role="alert">{error()}</p>
  </>;
}

render(() => <Counter />, document.querySelector("main"));
