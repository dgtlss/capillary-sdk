# Logging

Keep a bounded history of structured renderer logs and export it as JSON Lines.

## Usage

```sh
./capillary add @capillary/logging --trust
```

```js
import { createLogger } from "./capillary-plugins/@capillary/logging/index.js";

const log = createLogger({ level: "info", capacity: 50, redact: ["email"] });
log.info("Import complete", { rows: 12 });
log.warn("Skipped row", { line: 4, email: "example@example.com" });
const records = log.entries();
const lines = log.toJSONLines();
log.clear();
```

## Settings

No Capillary services or permissions are required. `level` sets the minimum severity in ascending order `debug`, `info` (default), `warn`, `error`. The matching methods return true for a stored entry and false for a filtered one. Entries have a UTC ISO time, level, message and flat fields. `capacity` defaults to 100 and accepts 1 to 1000. Oldest entries are removed first. `entries()` returns copies. `toJSONLines()` ends each record with a newline.

## Limitations

Use up to 16 fields with names of 1 to 64 UTF-16 code units and values of string, finite number, boolean or null. Messages are truncated to 2048 code units and string fields to 512. Field names containing password, passwd, secret, token, authorization, cookie or API key (apikey, api_key or api-key) are masked case-insensitively. `redact` adds exact field names, also case-insensitive. Messages and other fields can still contain sensitive data. Only log values safe to retain. The plugin does not write to the console, disk or network.

## Tests

From this directory run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 26 use `node tests/test.mjs`.
