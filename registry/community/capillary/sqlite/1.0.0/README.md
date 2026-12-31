# SQLite

For the Capillary web renderer on macOS and Windows.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/sqlite ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { documents } from "./capillary-plugins/@capillary/sqlite/index.js";

const drafts = await documents("drafts");
await drafts.set("today", { body: "Café at noon" });
const draft = await drafts.get("today");
console.log(draft?.body);
await drafts.remove("today");
```

## Settings and permissions

Merge `{"services":{"sqlite":true}}` into `capillary.json` and add `permissions: [.SQLite]` to the trusted window in `src/main.blood`. The grant covers the entire app database. Installation leaves these settings unchanged.

Opening a collection creates the shared `capillary_documents` table if needed. Use nonempty strings for collection names and IDs. The plugin binds both as SQL parameters. A write replaces any existing JSON document at the same collection and ID. A missing document returns `undefined` and stored JSON null returns `null`. Use JSON-compatible values and keep encoded requests and query results within the SDK's 1 MiB limits. TypeScript callers can use `documents<Draft>("drafts")` for an expected shape. Validate data separately when needed.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22.13 or later in the 22.x line for the built-in SQLite module. With Node 24 or 26, run `node tests/test.mjs`.
