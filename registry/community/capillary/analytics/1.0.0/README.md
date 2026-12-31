# Analytics

Count a fixed set of events in renderer memory. Each instance starts disabled.

## Usage

```sh
./capillary add @capillary/analytics --trust
```

```js
import { createAnalytics } from "./capillary-plugins/@capillary/analytics/index.js";

const counts = createAnalytics(["export.completed", "export.failed"]);
const consent = document.querySelector('input[name="local-analytics"]');
if (consent instanceof HTMLInputElement) {
    consent.addEventListener("change", () => {
        if (consent.checked) counts.optIn();
        else counts.optOut();
    });
}

function exportCompleted() {
    counts.track("export.completed");
    return counts.snapshot();
}
```

## Settings

No Capillary services or permissions are required. Use an initially unchecked consent control. Call `optIn()` only after the user agrees. `optOut()` immediately clears all counts and disables tracking. `reset()` clears counts while preserving the consent state. `enabled` exposes the current state. `track()` returns false while disabled, for unknown names or at the safe integer limit. `snapshot()` returns an independent copy of all counters.

## Limitations

Choose 1 to 128 unique event names of up to 64 characters. Begin with a lowercase ASCII letter and use only lowercase letters, digits, dots, underscores and hyphens. Use fixed labels without personal data or identifiers. There are no event properties, timestamps, automatic listeners, persistent storage or network requests. Reloading discards counts and consent. Opting out cannot erase copies your app has already made.

## Tests

From this directory run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 26 use `node tests/test.mjs`.
