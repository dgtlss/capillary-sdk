<script setup>
import { onUnmounted, ref } from "vue";

const count = ref(null);
const error = ref("");

async function run(command, value) {
  error.value = "";
  try {
    count.value = await capillary.invoke(command, value);
  } catch (cause) {
    error.value = cause.message;
  }
}

onUnmounted(capillary.on("changed", value => { count.value = value; }));
run("read");
</script>

<template>
  <header>
    <h1>Tally</h1>
    <button id="reset" :disabled="!count" @click="run('reset')">Reset</button>
  </header>
  <div><output aria-label="Count">{{ count ?? 0 }}</output> / 12</div>
  <ol aria-hidden="true">
    <li v-for="i in 12" :key="i" :class="{ filled: i <= count }"></li>
  </ol>
  <footer>
    <button id="undo" :disabled="!count" @click="run('undo')">Undo</button>
    <button id="add" :disabled="count === null || count === 12" @click="run('add', 1)">
      {{ count === 12 ? "Complete" : "Add one" }}
    </button>
  </footer>
  <p role="alert">{{ error }}</p>
</template>
