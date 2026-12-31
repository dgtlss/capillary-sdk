interface Desktop {
  http: {
    request(url: string, options: { method: "POST"; contentType: "application/json"; body: string }):
      Promise<{ status: number; body: string }>;
  };
  secure: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<null>;
    remove(key: string): Promise<null>;
  };
}

export function auth(host: string, desktop?: Desktop): Readonly<{
  signIn(code: string): Promise<void>;
  signedIn(): Promise<boolean>;
  signOut(): Promise<void>;
}>;
