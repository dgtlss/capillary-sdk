/// <reference path="../../renderer/capillary.d.ts" />
/// <reference path="../../renderer/compute.d.ts" />
interface CapillaryJobs {
  primes(limit: number): number;
}
if (capillary.compute) {
  const task: CapillaryTask<number> = capillary.compute("primes", 100, {
    priority: "high",
    onProgress: percent => percent.toFixed(),
    signal: new AbortController().signal,
  });
  task.cancel();
  // @ts-expect-error Unknown job
  capillary.compute("ping", 1);
  // @ts-expect-error Invalid input
  capillary.compute("primes", "100");
  // @ts-expect-error Invalid priority
  capillary.compute("primes", 100, { priority: "urgent" });
}
