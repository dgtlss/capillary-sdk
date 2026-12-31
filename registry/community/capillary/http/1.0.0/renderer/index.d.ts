interface Desktop {
  http: {
    request(url: string, options: { method: "GET" | "POST"; contentType?: "application/json"; body?: string }):
      Promise<{ status: number; body: string }>;
  };
}

export class HTTPError extends Error {
  constructor(status: number);
  readonly status: number;
}

export function jsonClient(host: string, desktop?: Desktop): Readonly<{
  get(path: string): Promise<unknown>;
  post(path: string, data: unknown): Promise<unknown>;
}>;
