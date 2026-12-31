interface Desktop {
  secure: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<null>;
    remove(key: string): Promise<null>;
  };
  fs: {
    read(path: string): Promise<string | null>;
    write(path: string, text: string): Promise<null>;
    remove(path: string): Promise<null>;
  };
}

/** The file change succeeded but this prior credential may still exist. */
export class VaultCleanupError extends Error {
  constructor(credential: string);
  readonly credential: string;
}

export function vault<T = unknown>(namespace: string, desktop?: Desktop): Readonly<{
  get(id: string): Promise<T | undefined>;
  set(id: string, value: T): Promise<void>;
  getBytes(id: string): Promise<Uint8Array | undefined>;
  setBytes(id: string, bytes: Uint8Array): Promise<void>;
  rotate(id: string): Promise<boolean>;
  remove(id: string): Promise<boolean>;
}>;
