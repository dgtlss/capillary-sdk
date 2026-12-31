interface Desktop {
  secure: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<null>;
    remove(key: string): Promise<null>;
  };
}

export function keychain(namespace: string, desktop?: Desktop): Readonly<{
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
}>;
