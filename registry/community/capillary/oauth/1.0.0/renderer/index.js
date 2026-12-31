import { browserFlow } from "./flow.js";

export function oauth(options, desktop = capillary) {
  const run = browserFlow(options, desktop);
  return Object.freeze({ signIn: signal => run("oauth", signal) });
}
