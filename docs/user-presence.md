# Local user presence

Use the system prompt to check the local device user's presence before a UI action. Capillary sends a short reason to the OS and receives a Boolean. The app never receives a fingerprint, PIN, biometric template, account ID or reusable credential.

## Enable a trusted web window

In `src/main.blood`, add the `.UserPresence` permission only to the windows that should be able to query availability and request prompts. Keep the other permissions the app already needs.

```blood
pub fn configure() -> capillary.App {
    capillary.App {
        windows: [
            capillary.Window { title: "Notes", permissions: [.UserPresence] },
            capillary.Window { id: "about", title: "About", page: "about.html", visible: false }
        ]
    }
}
```

Rebuild after changing grants. No service setting, plugin or `.Secure` permission is required. With no grant in the app, builds omit the presence bridge extension, authentication framework and host implementation. The native-controls renderer has no web bridge. Use `./capillary inspect ./Notes --json` on a trusted project to check window declarations.

In an enabled app the bridge extension is installed in every web window. Blood uses the host's window identity to check both calls. An ungranted window receives `forbidden`, even when invoking the underlying command directly. Every script in a granted document can request a prompt. Review scripts and dependencies before granting access.

## Check and verify

Keep the preview hidden in HTML. Run this in a page module and request verification only from an intentional user action.

```js
const presence = capillary.presence;
const reveal = document.querySelector("#reveal");
const preview = document.querySelector("#preview");
reveal.disabled = true;

if (presence && await presence.available().catch(() => false)) {
  reveal.disabled = false;
  reveal.onclick = async () => {
    preview.hidden = true;
    reveal.disabled = true;
    try {
      if (await presence.verify("Show the private preview")) preview.hidden = false;
    } catch {
      preview.hidden = true;
    } finally {
      reveal.disabled = false;
    }
  };
}
```

| Bridge method | Behavior |
| --- | --- |
| `available(): Promise<boolean>` | Checks the current device without a prompt. Availability can change. |
| `verify(reason: string): Promise<boolean>` | Requests fresh verification for the foreground window. Only literal `true` indicates success. |
| `onPowerChange(handler): () => void` | Subscribes to `"suspend"` and `"resume"` on supported hosts with power events enabled. Returns an unsubscribe function. |

The underlying requests are `cap.presence.available` with JSON `null` and `cap.presence.verify` with a JSON string. Use a nonblank reason of at most 256 UTF-8 bytes without ASCII controls. Avoid sensitive data in the prompt or diagnostic logs. Bad arguments reject with `invalid_argument`. Missing grants, transport failures and other errors reject. Cancellation, unavailable hardware and unsuccessful verification return false. Keep access closed on either outcome. Never automatically retry a failed prompt.

| Platform | Verification |
| --- | --- |
| macOS 15+ on Apple Silicon | Touch ID via a new LocalAuthentication context, biometric-only policy, no reuse of device unlock and no password fallback. Unenrolled or locked-out devices cannot verify. |
| Windows 11 x64, build 22000+ | Windows Hello via the [desktop UserConsentVerifier interop API](https://learn.microsoft.com/windows/win32/api/userconsentverifierinterop/nf-userconsentverifierinterop-iuserconsentverifierinterop-requestverificationforwindowasync), owned by the requesting HWND. Build with the Windows 11 SDK and C++/WinRT. Only `Verified` succeeds. Windows policy can allow a PIN or other methods. |
| Windows without desktop interop, Linux, smoke builds | Both operations return false in a granted window. Smoke builds never open authentication prompts. |

## Lock on inactivity and sleep

For power events, merge this option into `capillary.json` and rebuild.

```json
{ "desktop": { "powerEvents": true } }
```

On macOS and Windows the host invalidates pending verification and forwards each transition to granted web windows. The existing [Blood activation events](desktop-background.md) still run. Calling `onPowerChange` without this setting throws `unavailable`. Power notifications are best effort. They may arrive late or be missed during suspension. Screen locking, focus changes and system sleep are different events.

The [App Lock plugin](../registry/community/capillary/app-lock/1.0.0/README.md) starts locked, checks elapsed time on access and requires explicit verification after inactivity, sleep, wake or page hiding. It discards interrupted unlocks. Each document needs its own controller. The [Biometrics plugin](../registry/community/capillary/biometrics/1.0.0/README.md) provides a standalone availability and verification API.

## Enforce sensitive actions in the application

A renderer can bypass its UI, invoke any granted command and forge values sent back to Blood. Local presence supplies a UI decision only. It grants no command permissions and creates no authenticated server session. Keep sensitive actions in trusted handlers or on a server, check authorization there on every request and never accept a renderer-supplied `verified` flag as proof. If a high-risk operation requires fresh proof, enforce that in the trusted component performing the operation.

Keep sensitive content out of the initial HTML. Clear it on lock, cancel pending reads and discard replies from an earlier session. Hiding content does not encrypt data, purge webview memory, protect snapshots, revoke other grants or lock other windows.

## Verification

From the SDK checkout run `blood test core -k presence` and `python3 tests/user_presence_test.py`. In a graphical session set `CAPILLARY_TEST_PRESENCE=1` before running the Python test to also compile release builds with and without the grant and run a two-window smoke test. It checks validation, isolation, fail-closed replies and event subscription without asking for credentials. Actual enrollment, acceptance, cancellation and system sleep require separate manual checks on each target device.
