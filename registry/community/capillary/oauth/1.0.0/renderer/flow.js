// The HTTPS broker creates three independent random values. Only the ticket
// travels to the browser. Proof stays in this invocation until redemption.
const token = value => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const lifetime = 300000;

export function browserFlow({ host, scheme }, desktop) {
  if (typeof host !== "string" || host.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))
    throw new TypeError("Expected a lowercase DNS host");
  if (typeof scheme !== "string" || scheme.length > 39 ||
      !/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/.test(scheme))
    throw new TypeError("Expected a reverse-domain app scheme");

  async function post(path, payload) {
    const response = await desktop.http.request("https://" + host + "/desktop/" + path, {
      method: "POST", contentType: "application/json", body: JSON.stringify(payload),
    });
    if (response.status !== 200) throw new Error();
    return JSON.parse(response.body);
  }

  let busy = false;
  return async function run(action, signal) {
    if (!["oauth", "register", "authenticate"].includes(action)) throw new TypeError("Invalid action");
    if (busy) throw new Error("Authentication already in progress");
    if (signal?.aborted) throw new Error("Authentication cancelled");
    busy = true;
    const deadline = Date.now() + lifetime;
    let stopped = false, timer, unsubscribe, cancel;
    try {
      return await new Promise((resolve, reject) => {
        function stop(message) {
          stopped = true;
          reject(new Error(message));
        }
        function active() {
          if (Date.now() >= deadline) stop("Authentication timed out");
          return !stopped;
        }
        cancel = () => stop("Authentication cancelled");
        signal?.addEventListener("abort", cancel, { once: true });
        timer = setTimeout(() => stop("Authentication timed out"), lifetime);
        async function start() {
          const { ticket, state, proof } = await post("start", { action });
          if (!active()) return;
          if (![ticket, state, proof].every(token) || new Set([ticket, state, proof]).size !== 3)
            throw new Error();
          // Match the literal registered path, state and exactly one code.
          // Do not normalize untrusted URLs or accept extra parameters.
          const prefix = scheme + ":/desktop/" + action + "?state=" + state + "&code=";
          const code = new Promise(accept => {
            unsubscribe = desktop.on("auth.return", url => {
              if (typeof url === "string" && url.startsWith(prefix) && token(url.slice(prefix.length)))
                accept(url.slice(prefix.length));
            });
          });
          const opened = await desktop.process.run("auth-browser", { host, ticket });
          if (opened !== true) throw new Error();
          const value = await code;
          if (!active()) return;
          const result = await post("exchange", { action, state, proof, code: value });
          if (!active()) return;
          if (!token(result.session)) throw new Error();
          resolve(result.session);
        }
        start().catch(() => stop("Authentication failed"));
      });
    } finally {
      stopped = true;
      busy = false;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      unsubscribe?.();
    }
  };
}
