# HTTP

For the Capillary web renderer on macOS and Windows.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/http ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { jsonClient, HTTPError } from "./capillary-plugins/@capillary/http/index.js";

const api = jsonClient("api.example.com");
export async function createDraft(title) {
  return api.post("/drafts", { title });
}
export async function findDraft(id) {
  try {
    return await api.get("/drafts/" + encodeURIComponent(id));
  } catch (error) {
    if (error instanceof HTTPError && error.status === 404) return undefined;
    throw error;
  }
}
```

## Settings and permissions

Merge `{"services":{"http":["api.example.com"]}}` into `capillary.json` and set `permissions: [.HTTP]` on the trusted window in `src/main.blood`. Replace the example host in both places with your exact lowercase hostname. Installation leaves these settings unchanged. The window can access every host on the allowlist.

Each client targets a single HTTPS host on the default port. Pass a path starting with one slash, optionally including a query. Absolute URLs, backslashes and fragments are rejected. The bridge supports GET and POST. POST encodes the value as JSON and sends `application/json`. Keep encoded requests and UTF-8 responses within 1 MiB.

Responses outside 200–299, including redirects, reject with `HTTPError` and a numeric `status`. A 204 or 205 returns `undefined`. Other successes must contain valid JSON. Network and permission errors propagate from the bridge. Validate response data before use.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
