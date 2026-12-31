# Permissions

Give people a settings panel for reviewing what an app uses, why it needs access and which choices they can change. Supports the Capillary web renderer on macOS, Windows and Linux. The same controller works without the panel through JSON-ready snapshots.

## Usage

Review the source, then install from the SDK root and rebuild your app.

```sh
./capillary add @capillary/permissions ./Notes --trust
```

This example lets a person enable or block a **Paste from clipboard** feature. The plugin itself needs no services or permissions. This example uses `permissions: [.Storage, .ClipboardRead]` in the trusted Blood window for the preference and the actual paste action. Preserve any other required grants. The panel never reads clipboard contents.

Add the stylesheet to the page head and the controls to the body. Place the panel below the page’s h1.

```html
<link rel="stylesheet" href="./capillary-plugins/@capillary/permissions/permissions.css">
<div id="permissions"></div>
<textarea id="note" aria-label="Note"></textarea>
<button type="button" id="paste">Paste from clipboard</button>
<p id="feedback" role="status"></p>
<script type="module" src="main.js"></script>
```

In `web/main.js`, use the same app preference for both review and enforcement. Only a stored boolean true enables the feature.

```js
import { createPermissions } from "./capillary-plugins/@capillary/permissions/index.js";

const key = "allow-paste";
async function readPaste() {
    const value = await capillary.store.get(key);
    if (value === true) return "allowed";
    if (value === null || value === false) return "blocked";
    throw new Error("Invalid preference");
}

const permissions = createPermissions([{
    id: "ClipboardRead",
    label: "Clipboard access",
    purpose: "Read plain text only when you choose Paste from clipboard.",
    read: readPaste,
    set: async allowed => { await capillary.store.set(key, allowed); }
}]);

const unmount = permissions.mount(document.querySelector("#permissions"));
const feedback = document.querySelector("#feedback");
document.querySelector("#paste").addEventListener("click", async () => {
    try {
        if (await readPaste() !== "allowed") {
            feedback.textContent = "Allow clipboard access in App permissions to paste.";
            return;
        }
        const text = await capillary.clipboard.readText();
        if (text !== null) document.querySelector("#note").value += text;
        feedback.textContent = text === null ? "No text available." : "Pasted.";
    } catch {
        feedback.textContent = "Couldn’t paste. Check app and system permissions.";
    }
});
```

## State and controls

- Provide unique IDs of 1–64 ASCII characters starting with a letter and continuing with letters, digits, dots, underscores or hyphens. Choose distinct labels and describe consequences in plain text.
- `read()` must check app policy without prompting or changing access. Return `"allowed"`, `"blocked"`, `"unknown"` or `"unavailable"`. Omit `set` for view-only rows. Only known allowed or blocked states with a setter can change. Hooks can be asynchronous.
- `mount(container)` appends one panel and checks each row. Call the returned `unmount()` before mounting elsewhere. Removing a panel leaves any pending app operations running. The stylesheet supports light and dark appearance. Buttons retain focus and announce status changes.
- `snapshot()` returns independent rows in definition order without calling hooks. Before checking, each status is unknown. `managed` indicates a setter, `editable` reports current availability and `pending` is `"checking"`, `"changing"` or null. `refresh()` checks idle rows and returns a snapshot. Call it after external changes.
- For a custom UI, first `await permissions.refresh()`. Only after a user choice, call e.g. `await permissions.set("ClipboardRead", false)`. Invalid, busy and noneditable requests reject. Identical choices skip the setter. A change always rechecks state, including after a rejected write. Inspect the returned row’s `error` for `"check-failed"` (status unknown), `"change-failed"` (write rejected or result differed) or null. Hook error details stay out of the panel and snapshots.

## Limitations

This is an app preference UI. It cannot enumerate, grant or revoke Blood window grants or OS permissions. A reported allowed preference cannot guarantee the underlying operation will succeed. Enforce choices in every relevant code path, including background work. Use trusted app logic to coordinate concurrent windows and guard privileged operations. Treat snapshots as display data. The example does not intercept normal text editing or OS paste shortcuts. The plugin has no persistent storage of its own.

## Tests and license

Run `./capillary plugin test registry/community/capillary/permissions/1.0.0` from the SDK root for offline tests. MIT, see LICENSE.
