import { browserFlow } from "../oauth/flow.js";

export function passkeys(options, desktop = capillary) {
  const run = browserFlow(options, desktop);
  return Object.freeze({
    register: signal => run("register", signal),
    authenticate: signal => run("authenticate", signal),
  });
}
