// Let Capillary supply verified runtime modules when the app is built.
// Never load plugin source into the Vite process or bundle a second copy.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function capillaryPlugins(project = process.cwd()) {
  const manifest = resolve(project, "capillary.json");
  const lock = resolve(project, "capillary.lock");
  const entries = new Map();
  return {
    name: "capillary-plugins",
    enforce: "pre",
    apply: "build",
    config() {
      // Stable CSS links let the host replace just a changed stylesheet.
      if (process.env.CAPILLARY_VITE_DEV === "1") {
        return { build: { rolldownOptions: { output: { assetFileNames: "assets/[name][extname]" } } } };
      }
    },
    buildStart() {
      entries.clear();
      this.addWatchFile(manifest);
      const roots = JSON.parse(readFileSync(manifest, "utf8")).plugins || {};
      if (!Object.keys(roots).length) return;
      this.addWatchFile(lock);
      const {plugins} = JSON.parse(readFileSync(lock, "utf8"));
      for (const name of Object.keys(roots)) {
        const pkg = plugins[name];
        if (!/^@[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(name) || pkg?.name !== name)
          this.error("Restore the plugin lock with capillary install before building.");
        const file = pkg.renderer ? "index.js" : Object.keys(pkg.commands || {}).length ? "bridge.js" : null;
        if (file) entries.set(name, "/capillary-plugins/" + name + "/" + file);
      }
    },
    resolveId(source) {
      if (entries.has(source)) return { id: entries.get(source), external: "absolute" };
    },
  };
}
