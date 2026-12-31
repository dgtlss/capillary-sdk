export function cloud(origin: string, desktop?: CapillaryDesktop): {
  configuration(): Promise<Readonly<{
    revision: number;
    flags: Readonly<Record<string, boolean>>;
    config: Readonly<Record<string, boolean | string | number>>;
  }>>;
  adoption(options: {consent: boolean}): Promise<boolean>;
  /** Sends only allowlisted event fields after explicit consent. No automatic collection or retries. */
  crashes(events: readonly {date: string; cause: string; version?: string}[], options: {consent: boolean}): Promise<boolean>;
  license(action: "activate" | "validate" | "deactivate", key: string, deviceId: string): Promise<boolean>;
};
