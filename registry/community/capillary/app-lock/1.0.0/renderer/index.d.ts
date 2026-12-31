interface Desktop {
  app: { platform: string };
  presence?: {
    verify(reason: string): Promise<boolean>;
    onPowerChange(handler: (event: "suspend" | "resume") => void): () => void;
  };
}

export type LockChange = "verified" | "manual" | "idle" | "suspend" | "resume" | "hidden" | "disposed";
export function appLock(options: {
  reason: string;
  idleMs?: number;
  onChange?: (locked: boolean, cause: LockChange) => void;
}, desktop?: Desktop): Readonly<{
  readonly locked: boolean;
  lock(): void;
  unlock(): Promise<boolean>;
  dispose(): void;
}>;
