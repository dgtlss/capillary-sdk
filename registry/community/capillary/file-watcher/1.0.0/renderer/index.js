// The bridge polls modification times and waits for each callback to finish.
export async function watchText(path, handler, options = {}, desktop = capillary) {
  if (typeof path !== "string" || !path || typeof handler !== "function")
    throw new TypeError("Expected a file path and change handler");

  let stopped = false;
  const stop = await desktop.fs.watch(path, async modified => {
    if (stopped) return;
    // The file can disappear between the stat and the read.
    const text = modified === null ? null : await desktop.fs.read(path);
    if (!stopped) await handler({ path, modified, text });
  }, options);

  return () => {
    if (stopped) return;
    stopped = true;
    stop();
  };
}
