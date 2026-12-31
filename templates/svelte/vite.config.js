import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  root: "ui",
  base: "./",
  plugins: [svelte({ configFile: false })],
  build: { outDir: "../web", emptyOutDir: true },
});
