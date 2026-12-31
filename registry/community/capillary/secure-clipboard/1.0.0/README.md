# Secure Clipboard

Temporary plain-text copies for Capillary 1.5 web renderers on macOS, Windows and Linux. Expiry makes a best-effort attempt to replace unchanged text with an empty string. Other apps can read the text immediately.

## Usage

Review the plugin, then run this from the SDK root with your project path.

```sh
./capillary add @capillary/secure-clipboard ./Notes --trust
```

Grant `permissions: [.ClipboardRead, .ClipboardWrite]` to a trusted window in `src/main.blood` and rebuild. No service setting is needed in `capillary.json`. Installation grants neither permission. Use an ES module at the root of your web assets.

```js
import { secureClipboard } from "./capillary-plugins/@capillary/secure-clipboard/index.js";

const board = secureClipboard();
export async function copySelection(text, showStatus) {
  const { done } = await board.copy(text, 15000);
  showStatus("Copied");
  const outcome = await done;
  if (outcome === "failed") showStatus("Check your clipboard and clear it manually");
}
export async function lockScreen() {
  return board.clear();
}
export async function closeView() {
  return board.dispose();
}
```

Copy only after an explicit user action. Handle rejected copies in the UI. The plugin reads and discards the current clipboard before writing to check read access. This may prompt the user. A denied read prevents the copy. A rejected write leaves any existing timer in place. The host may have changed the clipboard even if the write reply failed.

## Expiry and cleanup

- `copy(text, timeoutMs)` accepts nonempty Unicode text without NUL and an integer duration from 1 to 300000 ms (default 30000). The bridge limits a JSON-encoded request to 1 MiB. The timer starts on successful write.
- Await the returned `done` promise to observe `"cleared"` (empty text written), `"changed"` (different text or no text), `"superseded"` (a later successful copy through this module) or `"failed"` (read or write error during cleanup). Failure leaves the clipboard state uncertain. There is no blind retry. The plugin holds the copied string in memory until completion.
- `await board.clear()` attempts early cleanup. `await board.dispose()` also closes the controller to new copies. Both return the cleanup outcome or `"idle"` if this controller has no pending copy. Calls through this module and clipboard bridge run in order. An older controller cannot cancel another controller’s timer.
- A pagehide listener attempts disposal during an active copy. Await disposal before deliberate navigation or shutdown. Create a new controller if the page is restored. Suspension, termination, timer throttling and bridge failures can delay or prevent cleanup.

## Security limits

The bridge exposes separate text reads and writes. Cleanup compares the exact text immediately before writing. It cannot detect a later identical copy or a change between the read and write. A competing app or window could lose newer data in that interval. Text conversion by the OS can also prevent a match. Use one controller in one window.

Clipboard history, synchronization, other formats, screenshots and copies already taken by other applications are outside this plugin’s control. Empty text does not securely erase data. Avoid copying values that must remain private. All scripts in the granted window can access the system clipboard.

## Tests and license

Run `./capillary plugin test registry/community/capillary/secure-clipboard/1.0.0` from the SDK root with Node 22 or newer. Tests use a disposable in-memory clipboard. MIT, see [LICENSE](LICENSE).
