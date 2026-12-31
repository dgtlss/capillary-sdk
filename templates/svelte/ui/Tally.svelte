<script>
  import { onMount } from "svelte";

  let count = $state(null);
  let error = $state("");

  async function run(command, value) {
    error = "";
    try {
      count = await capillary.invoke(command, value);
    } catch (cause) {
      error = cause.message;
    }
  }

  onMount(() => {
    const stop = capillary.on("changed", value => { count = value; });
    run("read");
    return stop;
  });
</script>

<header>
  <h1>Tally</h1>
  <button id="reset" disabled={!count} onclick={() => run("reset")}>Reset</button>
</header>
<div><output aria-label="Count">{count ?? 0}</output> / 12</div>
<ol aria-hidden="true">
  {#each Array(12) as _, i}
    <li class={{ filled: i < count }}></li>
  {/each}
</ol>
<footer>
  <button id="undo" disabled={!count} onclick={() => run("undo")}>Undo</button>
  <button id="add" disabled={count === null || count === 12} onclick={() => run("add", 1)}>
    {count === 12 ? "Complete" : "Add one"}
  </button>
</footer>
<p role="alert">{error}</p>
