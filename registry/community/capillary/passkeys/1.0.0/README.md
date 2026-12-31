# Passkeys

Register and use discoverable public-key credentials from a macOS or Windows web renderer. A separate top-level HTTPS relying party (RP) calls WebAuthn in the system browser. The RP server verifies the credential before issuing a desktop session.

## Usage

Review both packages, then install from the SDK root. The OAuth dependency supplies the shared browser handoff.

```sh
./capillary add @capillary/passkeys ./Notes --trust
```

Call one method per button click from a trusted page module.

```js
import { passkeys } from "./capillary-plugins/@capillary/passkeys/index.js";

const keys = passkeys({ host: "login.example.com", scheme: "com.example.desktop" });
export const enroll = signal => keys.register(signal);
export const signIn = signal => keys.authenticate(signal);
```

Each method accepts an optional AbortSignal and resolves to an opaque app session. Keep the window open until the user returns. Superseded, cancelled or expired flows should be restarted. Cancellation is local and does not remove a created passkey.

## Settings and permissions

Replace the example domain and scheme with values you own. Merge the following into capillary.json. Grant `.HTTP` for your broker and `.Process` for the reviewed browser helper only to the trusted sign-in window. All scripts there share the grants. Installation does not enable them.

```json
{
  "services": { "http": ["login.example.com"], "process": ["auth-browser"] },
  "desktop": { "schemes": ["com.example.desktop"], "singleInstance": true }
}
```

Bundle the [fixed-host helper and Blood handler](https://github.com/dgtlss/capillary-sdk/tree/main/examples/security-auth). Forward `.Activated` URL strings only to the waiting window as `auth.return`. Register the scheme by installing the macOS bundle or signed Windows MSIX. Portable Windows ZIPs do not register protocols.

## Server and browser

Implement the [broker contract](https://github.com/dgtlss/capillary-sdk/blob/main/docs/security-auth.md) for actions `register` and `authenticate`. Server code can import `ceremony` from `renderer/provider.js` with @simplewebauthn/server v13. Require recent, independent account authentication before enrollment. The example uses fresh OIDC authentication for registration. Passkey sign-in does not require a provider redirect.

Serve `renderer/webauthn.js` on the fixed RP website. After a user gesture call `credential("login.example.com", action, options)` there with server-issued options. Send the returned evidence directly to the RP server. Require a modern browser supporting WebAuthn JSON parsing and serialization, a discoverable credential and user verification. Validate origin, RP ID, type, challenge, user presence, user verification, credential ownership and authentication signature on the server. Persist verified keys and counter updates. Enforce one-use challenges and app redemption.

The local webview cannot act as the RP. Neither renderer messages nor unverified credential objects establish identity. No local biometric bypass, private-key access or credential storage is provided. Synced passkeys are possible.

## Tests and license

Run `./capillary plugin test registry/community/capillary/passkeys/1.0.0` from the SDK root. Tests use offline API fixtures without an authenticator. MIT license.
