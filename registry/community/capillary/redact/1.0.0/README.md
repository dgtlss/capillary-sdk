# Redact

Build a small diagnostic record from reviewed fields. Free text is masked unless it exactly matches a configured label. Error summaries omit messages, stack traces and causes.

Supports the Capillary web renderer on macOS, Windows and Linux with SDK 1.5.x or a compatible later 1.x release. No services, permissions, listeners, storage or network access are required.

## Usage

Review the sources, then run these commands from the SDK root. Replace `./Counter` with your app directory. The second plugin is optional and supplies the in-memory logger for this example.

```sh
./capillary add @capillary/redact ./Counter --trust
./capillary add @capillary/logging ./Counter --trust
```

Rebuild and use a page module at the web root. This example uses the counter template's existing `read` command. Keep log messages constant.

```js
import { createRedactor } from "./capillary-plugins/@capillary/redact/index.js";
import { createLogger } from "./capillary-plugins/@capillary/logging/index.js";

const safe = createRedactor({ fields: ["count", "phase", "metrics"], labels: ["loaded"] });
const log = createLogger({ capacity: 20 });

export async function refresh() {
    try {
        const count = await capillary.invoke("read");
        log.info("Counter read", safe.logFields({ count, phase: "loaded" }));
        return count;
    } catch (error) {
        log.error("Counter read failed", safe.error(error));
        return null;
    }
}

const report = safe.redact({ metrics: { count: 3, phase: "unreviewed" } });
// { metrics: { count: 3, phase: "[redacted]" } }
```

## Settings and limits

- `fields` replaces the default list of `count`, `ok`, `durationMs` and `status`. Pick up to 16 exact names, including container names. The same selection applies at every level. Only own enumerable properties of plain records are selected. Unselected keys disappear. Common credential and personal fields such as passwords, authorization, tokens, cookies, keys, PINs, email and phone are masked even if selected. Matching is conservative and can also mask unrelated names.
- `labels` defaults to an empty array. Supply up to 64 fixed, non-sensitive strings. Both lists require unique, case-sensitive names of 1–64 ASCII letters, digits, dots, underscores or hyphens starting with a letter. Avoid the reserved names `prototype`, `constructor` and `toJSON`.
- `redact(value)` copies plain objects and arrays. It keeps null, booleans, approved labels and finite numbers under selected fields. Bare numbers are masked. Other strings, unsupported values, cycles, accessors and containers at the depth limit become `"[redacted]"`. No getters or serialization hooks are needed. JavaScript proxies can still run code during inspection.
- `maxDepth` defaults to 4 (1–8), with the root at depth zero. `maxNodes` defaults to 128 (1–512) and counts the root, array slots and selected values, including masked ones. Remaining fields and array items are omitted once exhausted. Traversal follows configured field order and array order.
- `logFields(value)` returns flat fields suitable for `@capillary/logging`. Nested containers are masked and an invalid root yields an empty object.
- `error(reason)` returns only `{ kind, code }`. Unrecognized error names become `"Unknown"`. Only known bridge codes such as `forbidden` and `too_large` survive, otherwise `code` is null. These labels can be spoofed and must never drive authorization.

Use static field and label lists. Review numeric values too, as counts, timestamps or IDs can identify people. Avoid passing credentials into diagnostics. This plugin cannot scrub existing logs or automatically protect a separate crash reporter. Leave detailed crash capture disabled when errors could contain private text.

## Tests and license

From the SDK root run `./capillary plugin test registry/community/capillary/redact/1.0.0` offline. The tests use Node.js and require no webview.

MIT.
