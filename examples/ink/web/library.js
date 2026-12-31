// Read before allowing a write. Never treat a failed read as an empty library.
function createInkLibrary({ invoke, store }) {
  let ready = false;
  let busy = false;
  return {
    get ready() { return ready; },
    async load() {
      if (busy) throw new Error("A library operation is in progress.");
      busy = true;
      ready = false;
      try {
        const saved = await store.get("library");
        const model = await invoke("library.load", saved ?? []);
        ready = true;
        return model;
      } finally { busy = false; }
    },
    async change(command, value) {
      if (!ready || busy) throw new Error("Wait for the library to load before saving.");
      busy = true;
      try {
        const proposal = await invoke(command, value);
        await store.set("library", proposal.saved);
        // A failed commit requires a fresh read before any further write.
        ready = false;
        const model = await invoke("library.commit", proposal);
        ready = true;
        return model;
      } finally { busy = false; }
    },
  };
}
