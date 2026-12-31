# OAuth

Use the system browser to sign in with OpenID Connect on macOS and Windows web renderers. Your HTTPS broker is the confidential OAuth client. It exchanges an authorization code using S256 PKCE and checks the ID token. The desktop receives an opaque app session. Provider tokens stay on the server.

## Usage

Review the source, then run from the SDK root.

```sh
./capillary add @capillary/oauth ./Notes --trust
```

In a trusted page module, connect a sign-in button to this function.

```js
import { oauth } from "./capillary-plugins/@capillary/oauth/index.js";

const client = oauth({ host: "login.example.com", scheme: "com.example.desktop" });
export async function signIn(signal) {
  return client.signIn(signal);
}
```

Pass an optional AbortSignal. Keep the window open. A second attempt on the same client rejects while busy. Cancellation or timeout stops waiting locally. It cannot cancel a browser action or undo a server exchange.

## Settings and permissions

Replace the example domain and scheme with values you control. Merge these entries into capillary.json and grant `.HTTP` and `.Process` only to the sign-in window. HTTP is for JSON POSTs to your broker. Process runs the bundled `auth-browser` helper. Any script in that window has both privileges. Installation leaves these grants unchanged.

```json
{
  "services": { "http": ["login.example.com"], "process": ["auth-browser"] },
  "desktop": { "schemes": ["com.example.desktop"], "singleInstance": true }
}
```

Bundle the [fixed-host helper and Blood handler](https://github.com/dgtlss/capillary-sdk/tree/main/examples/security-auth). Forward `.Activated` URL strings to the waiting window as `auth.return`. Install the macOS bundle or a signed Windows MSIX to register the scheme. A portable Windows ZIP cannot register it.

## Broker contract

Follow the [setup guide](https://github.com/dgtlss/capillary-sdk/blob/main/docs/security-auth.md) and the example server. Use an exact HTTPS provider callback, a trusted issuer, and a browser-bound session. The server imports `renderer/provider.js` with openid-client v6. Never pass provider secrets to a renderer.

- POST `/desktop/start` with `{"action":"oauth"}` returns 200 JSON with separate `ticket`, `state` and `proof` values. Generate each from 32 random bytes encoded as unpadded base64url.
- The helper accepts only the configured host and a ticket, opens `https://login.example.com/desktop/open/TICKET` and returns JSON true. Only the server decides where to authorize.
- After verification, return via `com.example.desktop:/desktop/oauth?state=STATE&code=CODE`. The desktop checks the literal path and state. POST `/desktop/exchange` receives `{action,state,code,proof}`. Atomically verify and consume the one-time code and return 200 with `{session}`. Code and session use the same 32-byte format. Expire flows after at most five minutes.

This is the OpenID Connect code flow with the openid scope. There is no generic OAuth-only identity inference, implicit flow, token persistence or refresh. Authorize API calls on the server. Never log URLs, codes, proofs or sessions.

## Tests and license

Run `./capillary plugin test registry/community/capillary/oauth/1.0.0` from the SDK root. Offline fixtures cover provider and desktop contracts. MIT license.
