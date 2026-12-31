interface Desktop {
  sqlite: { query(sql: string, params?: string[]): Promise<unknown[]> };
}

export interface Documents<T> {
  set(id: string, value: T): Promise<void>;
  get(id: string): Promise<T | undefined>;
  remove(id: string): Promise<void>;
}

export function documents<T = unknown>(collection: string, desktop?: Desktop): Promise<Documents<T>>;
