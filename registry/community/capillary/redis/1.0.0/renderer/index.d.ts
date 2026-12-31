interface Desktop {
  http: {
    request(url: string, options: { method: "POST"; contentType: "application/json"; body: string }):
      Promise<{ status: number; body: string }>;
  };
}

export function redis(host: string, desktop?: Desktop): Readonly<{
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { ttlSeconds?: number }): Promise<"OK">;
  del(key: string): Promise<0 | 1>;
}>;
