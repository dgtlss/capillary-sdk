import { capillaryPlugins } from "../capillary-vite.js";
import { defineConfig } from "vite";

export default defineConfig({
  root: "ui",
  plugins: [capillaryPlugins()],
  base: "./",
  build: { outDir: "../web", emptyOutDir: true },
});
