/// <reference path="../../renderer/capillary.d.ts" />
interface CapillaryJobs { count(data: number[]): number }
if (capillary.tasks) {
  const task: CapillaryTask<CapillaryFileIndex> = capillary.tasks.run("indexFiles", {
    directory: "notes", concurrency: 8, priority: "low", onProgress: value => value.toFixed(),
  });
  task.cancel();
  task.then(async index => {
    const hits: CapillarySearchHit[] = await index.search("needle", { fuzzy: true });
    hits[0]?.highlights.map(span => span.text);
    await capillary.tasks!.run("search", { index, text: "needle" });
    await index.close();
  });
  capillary.tasks.run("indexFiles", { directory: [new File([], "hello")] });
  const sum: CapillaryTask<number> = capillary.tasks.run("sumBytes", { buffer: "wave" });
  capillary.tasks.run("count", [1, 2, 3]);
  // @ts-expect-error Indexing requires a source.
  capillary.tasks.run("indexFiles", { concurrency: 8 });
  // @ts-expect-error A raw numeric index token is not a search capability.
  capillary.tasks.run("search", { index: 1, text: "needle" });
  // @ts-expect-error Buffers must be named by their grant.
  capillary.tasks.run("sumBytes", { buffer: new Uint8Array() });
}
