# Browser sign-in and passkeys

Use [OAuth](../registry/community/capillary/oauth/1.0.0/README.md) for OpenID Connect sign-in and [Passkeys](../registry/community/capillary/passkeys/1.0.0/README.md) for discoverable WebAuthn credentials. Both use a trusted sign-in window, the default system browser and your HTTPS server. The [integration example](../examples/security-auth/README.md) includes an app, a restricted browser launcher and a single-process server for testing.

The desktop plugins target the macOS and Windows web renderers. Linux, native-only windows, embedded provider login and offline account verification are outside this integration. Installation does not enable services or register a scheme.

## Integrate the desktop

Review the packages and their source first. The passkeys package depends on OAuth for the shared handoff. Install only OAuth if that is all you need.

```sh
./capillary add @capillary/passkeys ./Notes --trust
```

Pick a lowercase DNS hostname that you control and a unique reverse-domain scheme, up to 39 characters. Replace both examples everywhere, including the server and helper. Merge the following into capillary.json.

```json
{
  "desktop": { "schemes": ["com.example.desktop"], "singleInstance": true },
  "services": { "http": ["login.example.com"], "process": ["auth-browser"] }
}
```

Grant `permissions: [.HTTP, .Process]` only to the trusted window, and bundle the reviewed [auth-browser helper](../examples/security-auth/opener/main.go) with your signed release. All scripts in the window can reach every configured HTTP host and helper. Keep other content out of that window. No provider host, arbitrary URL opener, secure storage, clipboard or embedded network access is needed.

Add this branch to the Blood handler for the app's actual sign-in window. It carries untrusted input to the plugin for validation.

```blood
if req.kind == .Activated && req.name == "url" {
    let link = req.decode<str>()?
    ui.emit("main", "auth.return", link)
}
```

Use a page module. Call one method per user action and avoid simultaneous attempts in the same browser profile. The example uses one browser session cookie. A new attempt can invalidate the previous one.

```js
import { oauth } from "./capillary-plugins/@capillary/oauth/index.js";
import { passkeys } from "./capillary-plugins/@capillary/passkeys/index.js";

const settings = { host: "login.example.com", scheme: "com.example.desktop" };
const provider = oauth(settings);
const keys = passkeys(settings);
export const signIn = signal => provider.signIn(signal);
export const enroll = signal => keys.register(signal);
export const usePasskey = signal => keys.authenticate(signal);
```

Each operation returns a promise for an opaque session string. Use that value with your own authenticated server API. The example asks the server for the current account. Keep sessions in memory where possible. Enforce expiry, authorization and revocation on the server. Never derive identity from a link, renderer flag, decoded JWT payload or WebAuthn response alone.

## Browser handoff

Use HTTPS on the standard port. The desktop HTTP bridge sends JSON POSTs without a browser cookie jar. The server must return 200 JSON directly. Redirects fail. All protocol values named ticket, state, proof, code or session below are independent 32-byte cryptographically random values encoded as 43 unpadded base64url characters. These are separate from provider authorization codes and OAuth state.

1. POST `/desktop/start` takes `{"action":"oauth"}`, `{"action":"register"}` or `{"action":"authenticate"}`. Return `{ticket,state,proof}`. Bind all three to the action and a five-minute maximum lifetime. Keep the proof out of the browser, deep link and logs.
2. The plugin subscribes to `auth.return`, then invokes `capillary.process.run("auth-browser", {host,ticket})`. The helper checks its compiled host and ticket syntax, builds exactly `https://login.example.com/desktop/open/TICKET`, and asks the OS to open it. JSON true means the OS accepted the launch. It says nothing about the eventual sign-in.
3. Consume the ticket once. Bind the browser transaction to a new host-only Secure, HttpOnly, SameSite=Lax cookie. Rotate it at each phase. Use no-store responses, no-referrer, a restrictive CSP, frame restrictions and no analytics or third-party content. Require same-origin JSON requests for browser verification and disable cross-origin reads.
4. Complete the provider or passkey checks below. Show a clear confirmation before returning to the app. The literal link format is `com.example.desktop:/desktop/ACTION?state=STATE&code=CODE`. Keep the order, single slash and exact spelling. The plugin ignores unrelated, malformed and mismatched links. Only an active request can consume one.
5. POST `/desktop/exchange` takes `{action,state,code,proof}`. Atomically consume the code, checking the original action, state, proof, expiry and verified account. Reject a second use or wrong binding. The example limits codes to 60 seconds within the original transaction. Return `{session}` only on success.

Private schemes can be intercepted or claimed by other applications. A return code alone cannot be redeemed without the original proof. Schemes cannot establish app ownership, prevent denial of service, or protect a compromised renderer, browser or host. Use trusted devices and warn users against forwarded sign-in links. Expire abandoned requests on the server. Closing or reloading the window loses the proof and the listener. An AbortSignal or the five-minute client timeout stops waiting locally. It cannot undo an exchange already sent or a credential already created.

## OpenID Connect provider

The [server adapter](../registry/community/capillary/oauth/1.0.0/renderer/provider.js) uses [openid-client v6](https://github.com/panva/openid-client) on the server. The broker is a confidential web client. Register its **exact HTTPS callback** `https://login.example.com/desktop/callback` at a trusted issuer. Keep the client secret on the server. Require authorization code, query response mode, S256 PKCE, the openid scope, HTTPS discovery and token endpoints, and signed ID tokens with a trusted JWKS. The example uses the library's default signing algorithm and client authentication settings. Select compatible provider settings.

Create a new `authorizationCode(client, config, redirectURI)` per browser transaction. Redirect to its `url` and keep the single-use `finish` closure server-side. Pass the exact returned callback URL only after checking the browser session. The adapter includes random state, nonce and PKCE verifier, requires a code and matching state, and enables ID token signature verification. The library checks the token response including issuer, audience, time claims and nonce. Only the verified issuer and subject identify the account. Provider tokens are discarded. There is no implicit flow, access-token login, refresh or OAuth-only identity inference.

For registration, the example requests fresh provider login with `prompt=login` and `max_age=0`, then requires an authentication time within five minutes. Choose an appropriate assurance policy for enrollment. A ticket or user-supplied account ID cannot authorize enrollment.

## WebAuthn relying party

Serve [webauthn.js](../registry/community/capillary/passkeys/1.0.0/renderer/webauthn.js) on your dedicated HTTPS site. Call `credential(rpID, action, options)` from a user gesture on a top-level page. Pin the RP ID to the exact hostname. Neither the local capillary scheme nor the Windows local webview origin is an RP. The example needs a browser with `PublicKeyCredential.parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON` and `toJSON`, and a compatible authenticator supporting discoverable credentials and user verification. User verification may use a PIN. Passkeys may sync across devices.

The [server adapter](../registry/community/capillary/passkeys/1.0.0/renderer/provider.js) wraps [SimpleWebAuthn Server v13](https://simplewebauthn.dev/docs/packages/server). Use `ceremony(server, rpID, account)` only after verifying the account. Omit the account for discoverable sign-in. Send its public options to the browser and retain the challenge in the browser-bound session. Call `verify` once within two minutes. Enforce the following on the server.

- Reject cross-origin ceremonies and replay. Verify type, challenge, exact origin, RP ID hash, user presence and user verification. The sample asks for no attestation and makes no hardware provenance claim.
- Give each account a stable random user handle. Store the verified credential ID, public key, counter and owner. Reject duplicate IDs and unauthorized changes. Provide recovery and removal controls.
- For sign-in, resolve the stored credential by ID, compare its owner handle, verify the assertion signature and counter, then atomically persist the updated counter. A zero counter is possible with synced credentials. Issue a desktop code only after successful verification.

## Deployment checks

Use [macOS scheme registration](desktop-mac.md) or an installed [Windows MSIX](desktop-windows.md) with single-instance forwarding. Windows portable ZIPs do not register handlers. Verify return routing with the app already running. Test a cold browser launch as well as an existing browser session, including Windows helper job restrictions. Confirm the OS prompts, provider denial, cancellation, expiry, duplicate returns and revoked credentials on each supported platform. Offline contract tests cannot confirm browser policy, actual device enrollment, OS registration or issuer availability.
