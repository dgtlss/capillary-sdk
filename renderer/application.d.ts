type Resolve<T> = <K extends keyof T & string>(name: K) => T[K];
export function scope<T extends object>(factories: {
  [K in keyof T]: (get: Resolve<T>) => T[K];
}): {get: Resolve<T>; dispose(): void};
export function router<R extends Record<string, () => void | (() => void)>>(routes: R, fallback: keyof R & string, host?: Window):
  {navigate(key: keyof R & string): void; dispose(): void};

export interface Checkpoint<T> {
  restore(): Promise<T | null>;
  save(value: T): Promise<void>;
  clear(): Promise<void>;
}
export function checkpoint<T>(key: string, version: number, validate: (value: unknown) => value is T,
  store?: {get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown>; remove(key: string): Promise<unknown>}): Checkpoint<T>;
