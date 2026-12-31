# App Lock

Start a Capillary web window locked, then clear access after inactivity, sleep, wake or hiding the page. Unlocking requires an explicit verification request. Each controller covers one document.

Supported on Capillary SDK 1.5.x and later 1.x versions with macOS 15+ on Apple Silicon and Touch ID, or Windows 11 x64 (build 22000+) with Windows Hello. Build with the Windows 11 SDK and C++/WinRT headers. Hello may use a PIN. Linux, Windows 10 and native-controls windows have no supported verifier.

## Install and permissions

Review the package and run this from the SDK checkout with your app directory.

```sh
./capillary add @capillary/app-lock ./Notes --trust
```

Add `permissions: [.UserPresence]` to each trusted window in `src/main.blood`, preserving existing permissions. This allows scripts in the window to request verification. Merge the following into `capillary.json` to receive native sleep and wake events, then rebuild.

```json
{ "desktop": { "powerEvents": true } }
```

Installation changes neither setting. Keep the UI locked if configuration or verification fails.

## Usage

Set the sensitive section's `hidden` attribute in the initial HTML. Place the unlock button outside it. In a module at the web root, wire both the UI and the action handlers.

```js
import { appLock } from "./capillary-plugins/@capillary/app-lock/index.js";

const panel = document.querySelector("#private");
const button = document.querySelector("#unlock");
const lock = appLock({
  reason: "Unlock personal notes",
  idleMs: 120000,
  onChange(locked) {
    panel.hidden = locked;
    button.hidden = !locked;
    if (locked) document.querySelector("#preview").textContent = "";
  },
});

button.onclick = async () => {
  button.disabled = true;
  try {
    await lock.unlock();
  } finally {
    button.disabled = false;
  }
};
document.querySelector("#lock").onclick = lock.lock;
document.querySelector("#show").onclick = () => {
  if (lock.locked) return;
  document.querySelector("#preview").textContent = "Private preview";
};
```

- `locked` starts true. `onChange(locked, cause)` runs on transitions. The initial render belongs to the app.
- `idleMs` defaults to 300000 and accepts integers from 1 to 2147483647. Trusted pointer, wheel and non-repeated key input in the document renews the deadline while unlocked. Synthetic input and expired sessions cannot renew it. Reading `locked` checks elapsed time even if the timer was delayed.
- `unlock()` returns a promise. Only a fresh successful verification can move a locked controller to unlocked. Calling it while already unlocked returns true without a new prompt. Cancellation, a concurrent attempt, hidden page, failed verification or an expired attempt returns false. A bridge error rejects and leaves the window locked.
- `lock()` invalidates an outstanding attempt, even while already locked. Sleep, wake and page hiding also invalidate attempts. Returning to the page never opens a prompt automatically. `dispose()` locks permanently and removes listeners. Call it when unmounting.
- Native power delivery and JavaScript timers are best effort. Screen lock, blur and switching apps may not hide the page. Use `lock()` for additional app-specific events. Never rely on an overlay to suppress OS snapshots.

## Security boundary

Every window needs its own controller. Gate each sensitive UI action, clear rendered data and cancel in-flight work on lock. Recheck state after asynchronous work and discard replies from a previous session. The app must independently enforce authorization in trusted Blood handlers or on a server. A compromised renderer can bypass this controller. The plugin does not encrypt storage, remove command grants or lock other windows.

## Tests and license

Run `node tests/test.mjs` with Node 24+ from this directory. Tests use deterministic clocks and a substitute bridge without OS prompts. MIT, see [LICENSE](LICENSE).
