// Exchange a one-time code with an app-controlled HTTPS service. Never persist the code.
export function auth(host, desktop = capillary) {
  if (typeof host !== "string" || !/^[a-z0-9.-]{1,240}$/.test(host) ||
      host.split(".").some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-")) ||
      new URL("https://" + host).hostname !== host) throw new TypeError("Expected an exact lowercase hostname");
  const key = "auth.session." + host;
  async function post(action, payload) {
    return desktop.http.request("https://" + host + "/session/" + action, {
      method: "POST", contentType: "application/json", body: JSON.stringify(payload),
    });
  }
  return Object.freeze({
    async signIn(code) {
      if (typeof code !== "string" || !code.trim()) throw new TypeError("Expected a sign-in code");
      const {status, body} = await post("exchange", {code});
      if (status !== 200) throw new Error("Sign-in failed (HTTP " + status + ")");
      let token;
      try { token = JSON.parse(body)?.token; } catch { /* Do not include a response in the error. */ }
      if (typeof token !== "string" || !/^[!-~]{1,1024}$/.test(token)) throw new Error("Invalid session token");
      await desktop.secure.set(key, token);
    },
    async signedIn() {
      const token = await desktop.secure.get(key);
      if (token === null) return false;
      const {status} = await post("verify", {token});
      if (status === 401) return false;
      if (status !== 204) throw new Error("Session check failed (HTTP " + status + ")");
      return true;
    },
    async signOut() {
      const token = await desktop.secure.get(key);
      if (token === null) return;
      await desktop.secure.remove(key);
      const {status} = await post("revoke", {token});
      if (status !== 204 && status !== 401) throw new Error("Revocation failed (HTTP " + status + ")");
    },
  });
}
