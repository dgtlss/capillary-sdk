export interface TextChange {
  path: string;
  modified: number | null;
  text: string | null;
}

export interface WatchOptions {
  interval?: number;
  onError?: (error: unknown) => void;
}

interface Desktop {
  fs: {
    read(path: string): Promise<string | null>;
    watch(path: string, handler: (modified: number | null) => Promise<void>,
          options: WatchOptions): Promise<() => void>;
  };
}

export function watchText(path: string, handler: (change: TextChange) => void | Promise<void>,
                          options?: WatchOptions, desktop?: Desktop): Promise<() => void>;
