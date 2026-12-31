interface CapillaryTaskOptions extends CapillaryComputeOptions {
  /** Maximum simultaneous shards. The native worker and thread settings also apply. */
  concurrency?: number;
}
interface CapillaryFileIndex {
  readonly count: number;
  search(text: string, options?: CapillaryTaskOptions & CapillarySearchOptions): CapillaryTask<CapillarySearchHit[]>;
  close(): Promise<void>;
}
interface CapillaryTasks {
  run(name: "indexFiles", input: CapillaryTaskOptions & {
    directory: string | FileList | readonly File[];
  }, options?: CapillaryTaskOptions): CapillaryTask<CapillaryFileIndex>;
  run(name: "search", input: CapillaryTaskOptions & CapillarySearchOptions & {
    index: CapillaryFileIndex;
    text: string;
  }, options?: CapillaryTaskOptions): CapillaryTask<CapillarySearchHit[]>;
  run(name: "sumBytes", input: CapillaryComputeOptions & {
    buffer: string;
  }, options?: CapillaryComputeOptions): CapillaryTask<number>;
  run<K extends keyof CapillaryJobs & string>(
    name: K, input: CapillaryArguments<CapillaryJobs[K]>[0], options?: CapillaryComputeOptions
  ): CapillaryTask<CapillaryResult<CapillaryJobs[K]>>;
}
interface CapillaryDesktop {
  readonly tasks?: CapillaryTasks;
}
