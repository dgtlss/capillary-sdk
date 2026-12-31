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

<div class="stepper">
  <button id="less" aria-label="Decrease" disabled={count === null || count === -999999}
    onclick={() => run("change", -1)}>−</button>
  <output aria-label="Count">{count ?? 0}</output>
  <button id="more" aria-label="Increase" disabled={count === null || count === 999999}
    onclick={() => run("change", 1)}>+</button>
</div>
<button id="reset" disabled={!count} onclick={() => run("reset")}>Reset</button>
<p role="alert">{error}</p>
