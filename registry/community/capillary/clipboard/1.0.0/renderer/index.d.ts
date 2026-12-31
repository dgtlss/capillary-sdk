interface Desktop {
  clipboard: {
    readText(): Promise<string | null>;
    writeText(text: string): Promise<null>;
  };
}

export function clipboard(desktop?: Desktop): Readonly<{
  copyLines(lines: readonly string[]): Promise<void>;
  pasteLines(): Promise<string[] | undefined>;
  copyJSON(value: unknown): Promise<void>;
  pasteJSON(): Promise<unknown>;
}>;
