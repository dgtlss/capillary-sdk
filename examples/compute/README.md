# Prime Lab

Run `./capillary dev examples/compute` from the SDK checkout. Start two counts and use **Ping app** while they run. Each count uses its own native job, with Blood's `std.tasks.par_map` inside the job. Cancel either count independently.

Run `./capillary smoke examples/compute` to check the two results, progress, cancellation, command isolation and input limits in the packaged webview.

See [Parallel Blood jobs](../../docs/compute.md) for the API and limits.
