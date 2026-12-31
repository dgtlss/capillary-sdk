# Biometrics

Request a fresh local check before showing sensitive information in a Capillary web window. Requires SDK 1.5 or later in the 1.x series.

- On macOS 15+ on Apple Silicon, the host requests Touch ID with a new LocalAuthentication context and no password fallback.
- On Windows 11 x64 (build 22000 or later), the desktop Windows Hello prompt belongs to the requesting window. Hello can accept a PIN or another enrolled method. It cannot promise a biometric scan.
- Linux, Windows 10 and the native-controls renderer have no supported verifier. No biometric samples, PINs or reusable credentials reach the plugin.

## Install and grant access

Review the source and run this from the SDK checkout, replacing `./Notes` with your app directory.

```sh
./capillary add @capillary/biometrics ./Notes --trust
```

Add `permissions: [.UserPresence]` to the trusted window in `src/main.blood`, preserving its existing grants, and rebuild. This lets any script in that window check availability and request a prompt. Installation grants nothing. No service setting or `.Secure` permission is needed. Build on Windows with the Windows 11 SDK and C++/WinRT headers.

## Usage

In a page module at the web root, keep the preview hidden initially and use a button for verification.

```js
import { biometrics } from "./capillary-plugins/@capillary/biometrics/index.js";

const presence = biometrics();
const button = document.querySelector("#reveal");
const preview = document.querySelector("#preview");
button.disabled = true;
button.disabled = !(await presence.available().catch(() => false));
button.onclick = async () => {
  button.disabled = true;
  preview.hidden = true;
  try {
    if (await presence.verify("Show the private preview")) preview.hidden = false;
  } finally {
    button.disabled = false;
  }
};
```

`provider` identifies the platform API as `"touch-id"`, `"windows-hello"` or `null`. It says nothing about enrollment. `available()` never prompts. `verify(reason)` requires nonblank, single-line text up to 256 UTF-8 bytes. Keep secrets out of the prompt. Only literal `true` indicates success. Cancellation, a busy verifier, unsupported equipment and missing bridge support return `false`. Invalid arguments, denied window access and bridge failures reject. Keep the protected state closed on errors.

A successful result is local to the renderer. Every privileged operation still needs independent authorization by the application or server. A script in the window can skip this UI check. The plugin does not protect existing data in memory, sign requests or identify a remote account.

## Tests and license

Run `node tests/test.mjs` with Node 24+ from this directory. Offline tests substitute a bridge and never open a prompt. MIT, see [LICENSE](LICENSE).
