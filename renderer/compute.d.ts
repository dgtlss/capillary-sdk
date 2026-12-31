/** Merge job signatures here, for example primes(limit: number): number. */
interface CapillaryJobs {}
interface CapillaryComputeOptions {
  priority?: "low" | "normal" | "high";
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}
interface CapillaryTask<T> extends Promise<T> {
  cancel(): void;
}
interface CapillaryDesktop {
  readonly compute?: keyof CapillaryJobs extends never
    ? <T = unknown>(name: string, value?: unknown, options?: CapillaryComputeOptions) => CapillaryTask<T>
    : <K extends keyof CapillaryJobs & string>(
        name: K, value: CapillaryArguments<CapillaryJobs[K]>[0], options?: CapillaryComputeOptions
      ) => CapillaryTask<CapillaryResult<CapillaryJobs[K]>>;
}
