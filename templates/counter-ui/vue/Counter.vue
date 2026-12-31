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
  <div class="stepper">
    <button id="less" aria-label="Decrease" :disabled="count === null || count === -999999"
      @click="run('change', -1)">−</button>
    <output aria-label="Count">{{ count ?? 0 }}</output>
    <button id="more" aria-label="Increase" :disabled="count === null || count === 999999"
      @click="run('change', 1)">+</button>
  </div>
  <button id="reset" :disabled="!count" @click="run('reset')">Reset</button>
  <p role="alert">{{ error }}</p>
</template>
