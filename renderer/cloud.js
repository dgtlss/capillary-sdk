// No background work or default endpoint. This module is copied only on request.
export function cloud(origin, desktop = capillary) {
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new TypeError("Expected a bare HTTPS origin");
  const {id: appId, version, platform} = desktop.app;
  const channel = desktop.updates.channel ?? "stable";
  const request = async (path, data, expected = 200) => {
    const options = data === undefined ? {} :
      {method: "POST", body: JSON.stringify(data), contentType: "application/json"};
    const {status, body} = await desktop.http.request(url.origin + "/v1/" + path, options);
    if (status !== expected) throw new Error("Cloud request returned HTTP " + status);
    if (expected !== 204) return JSON.parse(body);
  };
  function settings(values, flags) {
    if (!values || typeof values !== "object" || Array.isArray(values) || Object.keys(values).length > 100)
      throw new TypeError("Invalid configuration");
    for (const [key, value] of Object.entries(values)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) || key === "constructor" || key === "prototype")
        throw new TypeError("Invalid setting name");
      if (typeof value === "boolean") continue;
      if (!flags && ((typeof value === "string" && [...value].length <= 1024) ||
          (Number.isFinite(value) && Math.abs(value) < 2 ** 53))) continue;
      throw new TypeError("Invalid setting value");
    }
    return Object.freeze(values);
  }
  let reporting;
  async function report() {
    const marker = "cloud.adoption." + channel;
    if (await desktop.store.get(marker) === version) return false;
    await request("adoption", {appId, version, platform, channel}, 204);
    await desktop.store.set(marker, version);
    return true;
  }
  return Object.freeze({
    async configuration() {
      const data = await request("config/" + encodeURIComponent(appId));
      if (data?.appId !== appId || !Number.isSafeInteger(data.revision) || data.revision < 1)
        throw new TypeError("Invalid app or revision");
      return Object.freeze({revision: data.revision, flags: settings(data.flags, true), config: settings(data.config, false)});
    },
    async adoption({consent} = {}) {
      if (consent !== true) return false;
      reporting ??= report().finally(() => { reporting = undefined; });
      return reporting;
    },
    async license(action, key, deviceId) {
      if (!["activate","validate","deactivate"].includes(action)) throw new TypeError("Invalid license action");
      const data = await request("licenses/" + action, {appId, key, deviceId});
      if (typeof data?.active !== "boolean") throw new TypeError("Invalid license reply");
      return data.active;
    },
  });
}
