/// <reference path="buffer.d.ts" />
/// <reference path="compute.d.ts" />
/// <reference path="dataset.d.ts" />
/// <reference path="scene.d.ts" />
/// <reference path="search.d.ts" />
/// <reference path="tasks.d.ts" />
/** Ambient declarations for local pages. The runtime installs this API at document start. */
interface CapillaryError extends Error {
  readonly code: string;
}

/** Merge your app's command signatures and event payloads into these two interfaces. */
interface CapillaryCommands {}
interface CapillaryEvents {}

type CapillaryArguments<Signature> = Signature extends (...args: infer Args) => unknown
  ? Args["length"] extends 0 | 1 ? Args : never
  : never;
type CapillaryResult<Signature> = Signature extends (...args: never[]) => infer Result ? Result : never;

type CapillaryCommandName<C> = keyof C extends never ? string : keyof C & string;
type CapillaryInvoke<Commands, Allowed extends CapillaryCommandName<Commands> = CapillaryCommandName<Commands>> = keyof Commands extends never
  ? <T = unknown>(command: Allowed, payload?: unknown) => Promise<T>
  : <Name extends Allowed & keyof Commands>(
      command: Name, ...args: CapillaryArguments<Commands[Name]>
    ) => Promise<CapillaryResult<Commands[Name]>>;
type CapillarySubscribe<Events> = keyof Events extends never
  ? <T = unknown>(event: string, handler: (value: T) => void) => () => void
  : <Name extends keyof Events & string>(event: Name, handler: (value: Events[Name]) => void) => () => void;

type CapillarySQLValue = string | number | null;
interface CapillarySettings<T> {
  get(): Promise<T>;
  set(value: T): Promise<T>;
  update(change: (current: T) => T | Promise<T>): Promise<T>;
  reset(): Promise<T>;
}

interface CapillaryStates {}
type CapillarySnapshot<T> = T extends object ? {readonly [K in keyof T]: CapillarySnapshot<T[K]>} : T;
interface CapillaryLiveState<T> {
  readonly ready: Promise<void>;
  readonly current: CapillarySnapshot<T> | undefined;
  readonly version: number;
  subscribe(handler: (value: CapillarySnapshot<T>) => void, onError?: (error: unknown) => void): () => void;
  dispose(): void;
}
type CapillaryBindingName = Exclude<CapillaryCommandName<CapillaryCommands>,
  "ready" | "value" | "version" | "subscribe" | "dispose" | "then" | `cap.${string}`>;
type CapillaryBindingArgs<K> = K extends keyof CapillaryCommands
  ? CapillaryArguments<CapillaryCommands[K]> : [payload?: unknown];
type CapillaryBindings<T, Names extends string> = [CapillaryBindingName] extends [never] ? never : {
  [K in Names]: null | ((value: CapillarySnapshot<T>, ...args: CapillaryBindingArgs<K>) => T)
};
type CapillarySignal<T, Names extends string = never> = Omit<CapillaryLiveState<T>, "current"> & {
  readonly value: CapillarySnapshot<T> | undefined;
} & {
  readonly [K in Names]: (...args: CapillaryBindingArgs<K>) => Promise<
    K extends keyof CapillaryCommands ? CapillaryResult<CapillaryCommands[K]> : unknown
  >
};
interface CapillaryState<T> {
  live(): CapillaryLiveState<T>;
  get(): Promise<T | undefined>;
  subscribe(handler: (value: T) => void, onError?: (error: unknown) => void): () => void;
}
type CapillaryCall<C> = keyof C extends never ? readonly [string, unknown?] : {
  [K in keyof C & string]: readonly [K, ...CapillaryArguments<C[K]>]
}[keyof C & string];
type CapillaryResponse<T> = {ok: true; value: T} | {ok: false; error: {code: string; message: string}};

interface CapillaryDesktop {
  readonly debug?: {
    track<T>(name: string, hooks: {snapshot(): T; restore(value: T): void | Promise<void>}): () => void;
    capture(name: string): boolean;
  };
  readonly signal: keyof CapillaryStates extends never
    ? <T = unknown, N extends CapillaryBindingName = never>(
        key: string, bindings?: CapillaryBindings<T, N>
      ) => CapillarySignal<T, N>
    : <K extends keyof CapillaryStates & string, N extends CapillaryBindingName = never>(
        key: K, bindings?: CapillaryBindings<CapillaryStates[K], N>
      ) => CapillarySignal<CapillaryStates[K], N>;
  readonly state: keyof CapillaryStates extends never
    ? <T = unknown>(key: string) => CapillaryState<T>
    : <K extends keyof CapillaryStates & string>(key: K) => CapillaryState<CapillaryStates[K]>;
  reader<Name extends CapillaryCommandName<CapillaryCommands>>(commands: readonly Name[]): CapillaryInvoke<CapillaryCommands, Name>;
  batch<const Calls extends readonly CapillaryCall<CapillaryCommands>[]>(commands: Calls): Promise<{
    [I in keyof Calls]: CapillaryResponse<Calls[I][0] extends keyof CapillaryCommands
      ? CapillaryResult<CapillaryCommands[Calls[I][0]]> : unknown>
  }>;
  readonly hot?: {
    accept<T = Record<string, unknown>>(path: string, handler: (module: T) => void | Promise<void>): () => void;
  };
  settings<T>(key: string, options: {
    defaults: T;
    version?: number;
    migrations?: Record<number, (previous: unknown) => unknown>;
    validate?: (value: unknown) => boolean;
  }): CapillarySettings<T>;
  readonly updates: {
    readonly channel: "stable" | "beta" | "nightly" | null;
    readonly notes: string | null;
    readonly provider: "sparkle" | "appinstaller" | null;
    check(): Promise<null>;
  };
  readonly notifications: { show(title: string, message?: string): Promise<null> };
  readonly sqlite: {
    query<Row = Record<string, CapillarySQLValue>>(sql: string, params?: readonly (CapillarySQLValue | boolean)[]): Promise<Row[]>;
  };
  /** Installed for apps declaring .UserPresence. The host checks the calling window. */
  readonly presence?: {
    available(): Promise<boolean>;
    verify(reason: string): Promise<boolean>;
    /** Requires desktop.powerEvents. Both transitions should invalidate pending verification. */
    onPowerChange(handler: (event: "suspend" | "resume") => void): () => void;
  };
  readonly secure: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<null>;
    remove(key: string): Promise<null>;
  };
  readonly http: {
    request(url: string, options?: { method?: "GET" | "POST"; body?: string; contentType?: "application/json" | "text/plain" }): Promise<{status: number; body: string}>;
  };
  readonly process: { run<T = unknown>(name: string, input?: unknown): Promise<T> };
  readonly fs: {
    read(path: string): Promise<string | null>;
    write(path: string, text: string): Promise<null>;
    remove(path: string): Promise<null>;
    stat(path: string): Promise<number | null>;
    list(path?: string): Promise<string[]>;
    watch(path: string, handler: (modified: number | null) => void | Promise<void>,
          options?: { interval?: number; onError?: (error: unknown) => void }): Promise<() => void>;
  };
  readonly app: Readonly<{ name: string; id: string; version: string; platform: "macos" | "linux" | "windows" }>;
  readonly CapillaryError: new (code: string, message: string) => CapillaryError;
  readonly invoke: CapillaryInvoke<CapillaryCommands>;
  readonly on: CapillarySubscribe<CapillaryEvents>;
  readonly once: CapillarySubscribe<CapillaryEvents>;
  readonly window: {
    readonly id: string;
    setTitle(title: string): Promise<null>;
    minimize(): Promise<null>;
    zoom(): Promise<null>;
    close(): Promise<null>;
  };
  readonly clipboard: {
    readText(): Promise<string | null>;
    writeText(text: string): Promise<null>;
  };
  readonly dialog: {
    message(title: string, message?: string): Promise<null>;
    confirm(title: string, message?: string, accept?: string): Promise<boolean>;
    importFile(): Promise<boolean | null>;
    openText(): Promise<{ name: string; text: string } | null>;
    saveText(name: string, text: string): Promise<boolean>;
  };
  readonly store: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<null>;
    remove(key: string): Promise<null>;
  };
}
declare const capillary: CapillaryDesktop;
interface Window { readonly capillary: CapillaryDesktop }
