export function redis(host, desktop = globalThis.capillary) {
  if (typeof host !== "string" || host.length > 253 ||
      !host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
    throw new TypeError("Expected an exact lowercase hostname");
  const url = new URL("https://" + host + "/");
  if (url.hostname !== host) throw new TypeError("Expected a canonical hostname");

  async function command(name, key, ...args) {
    if (typeof key !== "string" || !key) throw new TypeError("Expected a nonempty string key");
    const { status, body } = await desktop.http.request(url.href, {
      method: "POST", contentType: "application/json", body: JSON.stringify([name, key, ...args]),
    });
    if (!Number.isInteger(status) || status < 200 || status >= 300)
      throw new Error("Redis gateway HTTP " + status);
    let reply;
    try {
      reply = JSON.parse(body);
    } catch {
      throw new Error("Invalid Redis gateway JSON");
    }
    if (reply && Object.hasOwn(reply, "error")) throw new Error("Redis command failed");
    const result = reply?.result;
    if (name === "GET" && (typeof result === "string" || result === null)) return result;
    if (name === "SET" && result === "OK") return result;
    if (name === "DEL" && (result === 0 || result === 1)) return result;
    throw new Error("Invalid Redis gateway result");
  }

  return Object.freeze({
    get: key => command("GET", key),
    async set(key, value, { ttlSeconds } = {}) {
      if (typeof value !== "string") throw new TypeError("Expected a string value");
      if (ttlSeconds === undefined) return command("SET", key, value);
      if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0)
        throw new RangeError("Expected a positive integer TTL in seconds");
      return command("SET", key, value, "EX", ttlSeconds);
    },
    del: key => command("DEL", key),
  });
}
