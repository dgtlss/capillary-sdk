interface Desktop {
  clipboard: {
    readText(): Promise<string | null>;
    writeText(text: string): Promise<null>;
  };
}

export type ClipboardOutcome = "cleared" | "changed" | "superseded" | "failed";
export type ClearOutcome = Exclude<ClipboardOutcome, "superseded"> | "idle";

export function secureClipboard(desktop?: Desktop): Readonly<{
  copy(text: string, timeoutMs?: number): Promise<Readonly<{ done: Promise<ClipboardOutcome> }>>;
  clear(): Promise<ClearOutcome>;
  dispose(): Promise<ClearOutcome>;
}>;
