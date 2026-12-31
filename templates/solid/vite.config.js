import { capillaryPlugins } from "../capillary-vite.js";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

export default defineConfig({
  root: "ui",
  base: "./",
  plugins: [capillaryPlugins(), solid()],
  build: { outDir: "../web", emptyOutDir: true },
});
