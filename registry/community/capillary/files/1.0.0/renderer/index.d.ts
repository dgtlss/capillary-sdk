type ChangeHandler = (modified: number | null) => void | Promise<void>;

interface Desktop {
  fs: {
    read(path: string): Promise<string | null>;
    write(path: string, text: string): Promise<null>;
    remove(path: string): Promise<null>;
    watch(path: string, handler: ChangeHandler): Promise<() => void>;
  };
}

export function records<T = unknown>(folder: string, desktop?: Desktop): Readonly<{
  read(id: string): Promise<T | undefined>;
  write(id: string, data: T): Promise<void>;
  remove(id: string): Promise<null>;
  watch(id: string, handler: ChangeHandler): Promise<() => void>;
}>;
