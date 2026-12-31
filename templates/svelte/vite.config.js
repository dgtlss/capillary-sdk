import { capillaryPlugins } from "../capillary-vite.js";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  root: "ui",
  base: "./",
  plugins: [capillaryPlugins(), svelte({ configFile: false })],
  build: { outDir: "../web", emptyOutDir: true },
});
