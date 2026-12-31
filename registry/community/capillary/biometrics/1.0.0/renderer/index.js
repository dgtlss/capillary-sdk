export function biometrics(desktop = globalThis.capillary) {
  const host = desktop?.presence;
  const provider = desktop?.app?.platform === "macos" ? "touch-id"
    : desktop?.app?.platform === "windows" ? "windows-hello" : null;
  let pending = false;

  return Object.freeze({
    provider,
    async available() {
      return provider !== null && (await host?.available()) === true;
    },
    async verify(reason) {
      if (typeof reason !== "string" || !reason.trim() || /[\x00-\x1f\x7f\ud800-\udfff]/u.test(reason)
          || new TextEncoder().encode(reason).length > 256)
        throw new TypeError("Expected a single-line reason of 1–256 UTF-8 bytes");
      if (!provider || !host || pending) return false;
      pending = true;
      try {
        return (await host.verify(reason)) === true;
      } finally {
        pending = false;
      }
    },
  });
}
