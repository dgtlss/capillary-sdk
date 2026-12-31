export interface BrowserOptions {
  /** Lowercase DNS host of the HTTPS broker compiled into the helper. */
  host: string;
  /** Registered reverse-domain scheme without the colon. */
  scheme: string;
}
export interface Desktop {
  http: {
    request(url: string, options: { method: "POST"; contentType: "application/json"; body: string }):
      Promise<{ status: number; body: string }>;
  };
  process: { run(name: string, input: unknown): Promise<unknown> };
  on(event: "auth.return", listener: (url: unknown) => void): () => void;
}
export function oauth(options: BrowserOptions, desktop?: Desktop): Readonly<{
  /** Returns an opaque application session issued by your server. */
  signIn(signal?: AbortSignal): Promise<string>;
}>;
