import { capillaryPlugins } from "../capillary-vite.js";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  root: "ui",
  base: "./",
  plugins: [capillaryPlugins(), vue()],
  build: { outDir: "../web", emptyOutDir: true },
});
