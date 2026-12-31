interface Desktop {
  app: { platform: string };
  presence?: {
    available(): Promise<boolean>;
    verify(reason: string): Promise<boolean>;
  };
}

export function biometrics(desktop?: Desktop): Readonly<{
  /** Platform provider, independent of enrollment. */
  provider: "touch-id" | "windows-hello" | null;
  available(): Promise<boolean>;
  verify(reason: string): Promise<boolean>;
}>;
