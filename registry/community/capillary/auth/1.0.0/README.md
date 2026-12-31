# Auth

For the Capillary web renderer on macOS and Windows.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/auth ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { auth } from "./capillary-plugins/@capillary/auth/index.js";

const session = auth("login.example.com");
export async function completeLogin(oneTimeCode) {
  await session.signIn(oneTimeCode);
  return session.signedIn();
}
export async function logout() {
  await session.signOut();
}
```

## Settings and permissions

Merge `{"services":{"secure":true,"http":["login.example.com"]}}` into `capillary.json`. Use your own exact lowercase hostname in both places, up to 240 characters. Set `permissions: [.Secure, .HTTP]` on the trusted window in `src/main.blood`. Installation leaves these settings unchanged. All scripts in that window can access the app's credentials and allowed HTTP hosts.

Provide these HTTPS JSON POST routes on your own server. Enforce code expiry, single use and authorization on the server.

| Route | Request | Expected response |
| --- | --- | --- |
| `/session/exchange` | `{"code":"abc"}` | 200 with `{"token":"xyz"}` containing 1–1024 visible ASCII characters |
| `/session/verify` | `{"token":"xyz"}` | 204 for valid or 401 for invalid |
| `/session/revoke` | `{"token":"xyz"}` | 204 for revoked or 401 for already invalid |

The plugin stores the token under `auth.session.<host>` in Keychain or Credential Manager. A missing token or verification 401 makes `signedIn()` return false. Unexpected responses and network failures reject. Sign-out deletes the local token first. If revocation fails, the remote session may still be active. Keep codes and credentials out of logs.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
