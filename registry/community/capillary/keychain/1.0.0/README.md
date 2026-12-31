# Keychain

For the Capillary web renderer on macOS and Windows.

## Usage

After reviewing the source, run this from the SDK root with your app directory in place of `./Notes`.

```sh
./capillary add @capillary/keychain ./Notes --trust
```

Apply the settings below and rebuild. Use an ES module at the root of your web assets.

```js
import { keychain } from "./capillary-plugins/@capillary/keychain/index.js";

const account = keychain("work");
export async function saveToken(token) {
  await account.set("access-token", token);
}
export async function hasToken() {
  return (await account.get("access-token")) !== null;
}
export async function forgetToken() {
  await account.remove("access-token");
}
```

## Settings and permissions

Merge `{"services":{"secure":true}}` into `capillary.json` and add `permissions: [.Secure]` to the trusted window in `src/main.blood`. Installation leaves these settings unchanged. Any script in that window can read or change the app's credentials across namespaces.

Namespaces and names each accept 1–120 ASCII letters, digits, underscores or hyphens. The stored key is `keychain.<namespace>.<name>`. Values are strings. A missing key returns `null` and an empty string is preserved. Storage errors reject. Keep the app ID stable across releases.

macOS uses Keychain. Windows uses generic credentials in Credential Manager, subject to the OS credential size limit. Other applications running as the same Windows user may access these credentials. Never log secrets.

## Tests

From this plugin directory, run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 24 or 26, run `node tests/test.mjs`.
