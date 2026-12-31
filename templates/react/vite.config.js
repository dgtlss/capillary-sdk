import { defineConfig } from "vite";

export default defineConfig({
  root: "ui",
  base: "./",
  build: { outDir: "../web", emptyOutDir: true },
});
