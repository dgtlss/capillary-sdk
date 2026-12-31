import type { BrowserOptions, Desktop } from "../oauth/index.js";

export function passkeys(options: BrowserOptions, desktop?: Desktop): Readonly<{
  /** Returns an application session after server-authorized registration. */
  register(signal?: AbortSignal): Promise<string>;
  /** Returns an application session after server-verified authentication. */
  authenticate(signal?: AbortSignal): Promise<string>;
}>;
