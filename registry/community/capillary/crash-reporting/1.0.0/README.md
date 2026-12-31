# Crash Reporting

Collect JavaScript errors and unhandled promise rejections in a bounded, local history.

## Usage

```sh
./capillary add @capillary/crash-reporting --trust
```

```js
import { createCrashReporter } from "./capillary-plugins/@capillary/crash-reporting/index.js";

const reporter = createCrashReporter({ capacity: 10 });
reporter.start(window);
try {
    JSON.parse("incomplete");
} catch (error) {
    reporter.capture(error);
}
const localReports = reporter.reports();
// During teardown
reporter.stop();
reporter.clear();
```

## Settings

No Capillary services or permissions are required. `start()` listens on the current global event target by default. Repeating it on the same target is safe. Call `stop()` before switching targets. `stop()` removes listeners and preserves reports. `capture()` records a manually caught error even when listeners are stopped. `reports()` returns copies and `clear()` empties the history. `capacity` defaults to 20 and accepts 1 to 200, discarding oldest entries first.

## Limitations

By default each report contains a UTC ISO time, source and recognized error kind or `Unknown`. `includeDetails: true` also stores message and stack, truncated to 1024 and 8192 UTF-16 code units respectively. These may contain sensitive data including URLs and paths. The plugin does not suppress errors, persist reports, upload data or catch native crashes. Webviews may hide details of cross-origin errors. Reloading or losing the renderer discards all reports.

## Tests

From this directory run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 26 use `node tests/test.mjs`.
