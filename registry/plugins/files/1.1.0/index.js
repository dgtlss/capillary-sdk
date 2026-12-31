// One UTF-8 JSON file per record, scoped to the app's Files directory.
export function records(folder, desktop = capillary) {
  function segment(name) {
    if (typeof name !== "string" || !/^[a-z][a-z0-9_-]{0,62}$/.test(name) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(name)) throw new TypeError("Invalid record or folder name");
    return name;
  }
  const dir = segment(folder);
  const path = id => dir + "/" + segment(id) + ".json";
  return Object.freeze({
    async read(id) {
      const text = await desktop.fs.read(path(id));
      return text === null ? undefined : JSON.parse(text);
    },
    async write(id, data) {
      const text = JSON.stringify(data);
      if (text === undefined) throw new TypeError("Expected a JSON value");
      await desktop.fs.write(path(id), text);
    },
    remove: id => desktop.fs.remove(path(id)),
    watch: (id, handler) => desktop.fs.watch(path(id), handler),
  });
}
