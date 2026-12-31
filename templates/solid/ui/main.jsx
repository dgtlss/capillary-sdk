import { createSignal, For, onCleanup, onMount } from "solid-js";
import { render } from "solid-js/web";

function Tally() {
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
    <header>
      <h1>Tally</h1>
      <button id="reset" disabled={!count()} onClick={() => run("reset")}>Reset</button>
    </header>
    <div><output aria-label="Count">{count() ?? 0}</output> / 12</div>
    <ol aria-hidden="true">
      <For each={Array.from({ length: 12 }, (_, i) => i)}>
        {i => <li classList={{ filled: i < count() }} />}
      </For>
    </ol>
    <footer>
      <button id="undo" disabled={!count()} onClick={() => run("undo")}>Undo</button>
      <button id="add" disabled={count() === null || count() === 12} onClick={() => run("add", 1)}>
        {count() === 12 ? "Complete" : "Add one"}
      </button>
    </footer>
    <p role="alert">{error()}</p>
  </>;
}

render(() => <Tally />, document.querySelector("main"));
