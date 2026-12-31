function segment(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(value))
    throw new TypeError("Expected a credential name of 1–120 letters, digits, underscores or hyphens");
  return value;
}

export function keychain(namespace, desktop = capillary) {
  const prefix = "keychain." + segment(namespace) + ".";
  const key = name => prefix + segment(name);
  return Object.freeze({
    async get(name) {
      return desktop.secure.get(key(name));
    },
    async set(name, value) {
      if (typeof value !== "string") throw new TypeError("Expected a string credential");
      await desktop.secure.set(key(name), value);
    },
    async remove(name) {
      await desktop.secure.remove(key(name));
    },
  });
}
