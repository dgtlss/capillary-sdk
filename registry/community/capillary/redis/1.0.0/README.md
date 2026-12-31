# Redis REST

Read, write and expire string keys through a restricted HTTPS gateway on macOS and Windows. This web renderer plugin requires a service you control that accepts Redis command arrays as JSON. It cannot connect to a Redis TCP port or directly to providers that require a bearer token. Capillary's HTTP service supports no custom authorization headers or session cookies.

## Settings and permissions

Use a dedicated gateway hostname on a protected network with access controls outside the renderer. Keep Redis credentials on the server. Restrict commands, key namespaces, sizes and rates at the gateway. Never expose an unrestricted Redis proxy. If the gateway cannot enforce access without a client secret, this plugin is unsuitable.

After reviewing the source, run `./capillary add @capillary/redis --trust` from your app directory using your SDK launcher. Merge `{"services":{"http":["cache.example.com"]}}` into `capillary.json` and grant `.HTTP` to the trusted window in `src/main.blood`. Replace the example host in both places and rebuild. The grant covers every allowlisted host and all scripts in that window. Installation leaves permissions unchanged.

## Usage

From a module at the web root, supply the exact lowercase hostname.

```js
import { redis } from "./capillary-plugins/@capillary/redis/index.js";

const cache = redis("cache.example.com");
await cache.set("catalog:revision", "17", { ttlSeconds: 60 });
const revision = await cache.get("catalog:revision");
const removed = await cache.del("catalog:revision");
```

The client posts JSON to `https://cache.example.com/`. The gateway must accept this protocol and return a 2xx JSON response.

| Request body | Response body |
| --- | --- |
| `["GET","k"]` | `{"result":"value"}` or `{"result":null}` for a miss |
| `["SET","k","value"]` or `["SET","k","value","EX",60]` | `{"result":"OK"}` |
| `["DEL","k"]` | `{"result":1}` if deleted, otherwise `{"result":0}` |

Keys are nonempty strings. Values are strings. TTL is a positive integer in seconds. Omitting the TTL sets a persistent value. Methods resolve to the result field. HTTP failures, redirects, `{"error":"..."}`, invalid results and bridge failures reject. Writes are never retried. Keep encoded requests and UTF-8 responses below 1 MiB.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` with Node 22 from this directory or `node tests/test.mjs` on newer Node versions that removed the flag. Tests use an offline HTTP bridge fixture.
