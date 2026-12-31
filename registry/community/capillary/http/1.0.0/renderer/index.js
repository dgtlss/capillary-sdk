export class HTTPError extends Error {
  constructor(status) {
    super("HTTP " + status);
    this.name = "HTTPError";
    this.status = status;
  }
}

export function jsonClient(host, desktop = capillary) {
  if (typeof host !== "string" || !/^[a-z0-9.-]{1,253}$/.test(host) ||
      host.split(".").some(part => !part || part.length > 63 || part.startsWith("-") || part.endsWith("-")))
    throw new TypeError("Expected an exact lowercase hostname");
  const origin = "https://" + host;
  if (new URL(origin).hostname !== host) throw new TypeError("Expected a canonical hostname");

  async function request(path, options) {
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") ||
        /[\\#\x00-\x1f\x7f]/.test(path))
      throw new TypeError("Expected an absolute path without a fragment");
    const url = new URL(origin + path);
    const { status, body } = await desktop.http.request(url.href, options);
    if (status < 200 || status >= 300) throw new HTTPError(status);
    if (status === 204 || status === 205) return undefined;
    try {
      return JSON.parse(body);
    } catch {
      throw new SyntaxError("Expected a JSON response");
    }
  }

  return Object.freeze({
    get: path => request(path, { method: "GET" }),
    async post(path, data) {
      const body = JSON.stringify(data);
      if (body === undefined) throw new TypeError("Expected a JSON value");
      return request(path, { method: "POST", contentType: "application/json", body });
    },
  });
}
