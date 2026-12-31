# Desktop sign-in example

This example combines a Capillary app, a Go launcher with one fixed HTTPS destination and an optional Node.js relying party. Run it from an SDK checkout. The [integration guide](../../docs/security-auth.md) describes the protocol, server checks, permissions and platform limits. The example domains are placeholders. The server does not run during app setup or plugin installation.

## Offline checks

Run from the SDK root. Only the last two commands need the optional server dependencies. Install them once with Node.js 24 or newer. The tests then stay offline.

```sh
./capillary plugin test registry/community/capillary/oauth/1.0.0
./capillary plugin test registry/community/capillary/passkeys/1.0.0
go -C examples/security-auth/opener test ./...
npm --prefix examples/security-auth/server ci --ignore-scripts
node --test examples/security-auth/server/test.mjs
```

The server tests use fresh signing keys, a local issuer fixture, real token and signature validation and negative WebAuthn cases. The plugin tests use API fixtures for successful registration and authentication. No device, browser or live provider is exercised.

## Configure your own test deployment

1. Replace `login.example.com` throughout this example with your dedicated HTTPS hostname. Replace `com.example.desktop` with an app ID and matching scheme that you control. Keep the helper, renderer, Blood app settings, RP page and broker in agreement.
2. Register the broker as a confidential OIDC client with the exact callback `https://login.example.com/desktop/callback` using your hostname. Require S256, RS256 ID tokens, the openid scope, query responses and fresh login for enrollment. Configure the provider for client_secret_post or adapt discovery for its required client authentication method.
3. Set server-only environment variables `ISSUER` (exact HTTPS issuer), `CLIENT_ID`, `CLIENT_SECRET`, `TLS_CERT` and `TLS_KEY`. The last two are paths to PEM files outside the source tree. Run `node examples/security-auth/server/main.mjs`. The sample listens on HTTPS at IPv4 loopback port 8443. Use a trusted reverse proxy at your exact hostname on port 443 that verifies upstream TLS and preserves the hostname. Forward only the desktop routes, /rp.js and /webauthn.js. Disable caching, URL and body logging, external scripts and CORS. Keep the checkout, server files and secrets private.
4. Review both packages and run `./capillary add @capillary/passkeys examples/security-auth --trust`. This installs the OAuth dependency too. Run `./capillary check examples/security-auth`. The example already declares the scheme and single-instance routing, HTTP host, helper and sign-in window grants.
5. Build and bundle the helper below. Use a dedicated test app ID and signed test deployment. A plain build checks the app but does not bundle the external helper. Do not publish an example deployment.

### macOS

From the SDK root, with Go 1.22 or newer and the [release signing prerequisites](../../docs/signing.md), run the following commands with your existing signing identity and notarization profile. Release submits the signed build to Apple for notarization.

```sh
mkdir -p build
go -C examples/security-auth/opener build -o ../../../build/auth-browser .
./capillary release examples/security-auth --helper build/auth-browser --sign "$IDENTITY" --notarize "$PROFILE"
```

Install the app in Applications and confirm Launch Services routes your custom scheme to it.

### Windows

Use a Windows x64 developer shell with Go 1.22 or newer. Replace the example [update URL](../../docs/updates.md) and provide a trusted signing thumbprint. Configuring updates enables MSIX generation on release.

```powershell
New-Item -ItemType Directory -Force build
go -C examples/security-auth/opener build -o ../../../build/auth-browser.exe .
.\capillary.cmd updates https://downloads.example.com/desktop/stable examples\security-auth
.\capillary.cmd release examples\security-auth --helper build\auth-browser.exe --sign $env:THUMBPRINT
```

Install the signed MSIX to register the scheme. A ZIP does not do this. Test the default browser both closed and already running. The Windows host terminates helper child processes on return, which can affect browsers launched directly in the helper job.

## Exercise the flow

Sign in with OpenID Connect. Choose **Return to the desktop app** and confirm that the server supplies an account label. Choose **Create a passkey**, authenticate again with the same provider account, complete the browser prompt and return. Choose **Sign in with a passkey** and confirm the same account label. The renderer uses each session once for a profile request and does not persist it.

Keep this server in a controlled test environment. It stores all accounts, credentials, pending flows and 15-minute sessions in one process. Restarting it forgets them, including the public keys for any passkeys created. Remove test credentials from your authenticator afterwards. Before production, add durable transactional storage, bounded cleanup, rate limits, account recovery, credential management, enrollment policy, revocation, secure monitoring and incident handling. Review and update the server dependency lock regularly.
