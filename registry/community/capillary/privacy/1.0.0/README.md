# Privacy

Review versioned consent and manage specific collections of app-owned data with explicit app hooks. Supports the Capillary web renderer on macOS, Windows and Linux. No services, permissions, timers or storage access are enabled by the plugin.

## Usage

Review the source, then install from the SDK root and rebuild your app.

```sh
./capillary add @capillary/privacy ./Notes --trust
```

This example uses a single-user notes app with one writer. The trusted Blood window needs `.Storage` for its own local records, `.SaveText` for the optional export dialog and `.Message` for confirmation. Include these in the window’s permissions only for the features you use. Load `web/main.js` as a module. Keep the notice visible alongside the choices.

```html
<h2>Search history</h2>
<p>Save recent searches on this device to suggest them later. Remove entries older than
30 days when you run cleanup. Stopping collection keeps existing entries until you delete them.</p>
<button type="button" id="allow">Allow</button>
<button type="button" id="deny">Decline</button>
<button type="button" id="withdraw">Stop saving</button>
<button type="button" id="export">Export history</button>
<button type="button" id="expire">Clean up old entries</button>
<button type="button" id="erase">Delete history</button>
<p role="status" id="status"></p>
<script type="module" src="main.js"></script>
```

Use separate keys for the last decision and the data. Store timestamps in milliseconds since the Unix epoch. Only supply records intended for this user’s export.

```js
import { createPrivacy } from "./capillary-plugins/@capillary/privacy/index.js";

const version = "v2";
const key = "search-history";
async function historyRows() {
    const rows = await capillary.store.get(key);
    if (rows === null) return [];
    if (!Array.isArray(rows) || !rows.every(row =>
        typeof row?.query === "string" && Number.isSafeInteger(row.when) && row.when >= 0)) {
        throw new Error("Invalid history");
    }
    return rows.map(({ query, when }) => ({ query, when }));
}

const privacy = createPrivacy({
    purposes: [{
        id: "suggestions", version,
        read: () => capillary.store.get("suggestions-choice"),
        write: async record => { await capillary.store.set("suggestions-choice", record); }
    }],
    collections: [{
        id: "history", retentionDays: 30,
        exportData: historyRows,
        async deleteBefore(before) {
            const rows = await historyRows();
            const keep = rows.filter(row => row.when >= before);
            if (keep.length !== rows.length) await capillary.store.set(key, keep);
            return rows.length - keep.length;
        },
        async deleteData() {
            const rows = await historyRows();
            if (rows.length) await capillary.store.remove(key);
            return rows.length;
        }
    }]
});

// Call from the app's search handler. A failed read aborts collection.
async function remember(query) {
    if ((await privacy.consent("suggestions")).status !== "granted") return;
    const rows = await historyRows();
    rows.push({ query, when: Date.now() });
    await capillary.store.set(key, rows.slice(-100));
}

const status = document.querySelector("#status");
try {
    const current = await privacy.consent("suggestions");
    status.textContent = current.status === "outdated"
        ? "The notice has changed. Review your choice before saving more searches."
        : "Consent " + current.status + ".";
} catch {
    status.textContent = "Couldn’t read your choice. Search history is unavailable.";
}
function bind(id, action) {
    document.getElementById(id).addEventListener("click", async () => {
        try { status.textContent = await action(); }
        catch { status.textContent = "Couldn’t verify the result. Check stored data before retrying."; }
    });
}
for (const [id, decision] of [["allow", "granted"], ["deny", "denied"], ["withdraw", "withdrawn"]]) {
    bind(id, async () => {
        await privacy.decide("suggestions", version, decision);
        return "Consent " + (await privacy.consent("suggestions")).status + ".";
    });
}
bind("export", async () => {
    const bundle = await privacy.exportData("history");
    const saved = await capillary.dialog.saveText("history.json", JSON.stringify(bundle));
    return saved ? "History saved." : "Export cancelled.";
});
bind("expire", async () => {
    const ok = await capillary.dialog.confirm("Clean up history?", "Delete searches older than 30 days?", "Delete");
    if (!ok) return "Cleanup cancelled.";
    const result = await privacy.purgeExpired("history", { confirm: true });
    return "Deleted " + result.deleted + " old entries.";
});
bind("erase", async () => {
    const ok = await capillary.dialog.confirm("Delete history?", "Remove all saved searches on this device?", "Delete");
    if (!ok) return "Deletion cancelled.";
    const result = await privacy.deleteData("history", { confirm: true });
    return "Deleted " + result.deleted + " entries.";
});
```

## Contract and limits

- Configure purposes, collections or both. IDs and notice versions are 1–64 ASCII letters, digits, dots, underscores or hyphens starting with a letter or digit. Use a distinct version whenever the notice changes. Hooks can be asynchronous. Bind them to the current user and validate authorization in trusted code.
- `consent(id)` reads the latest decision. Return null from the hook for no record. Check **status** for `missing`, `outdated`, `granted`, `denied` or `withdrawn`. Only current `granted` permits collection. A previous version’s record remains available for review. Malformed records and read failures reject. Never interpret an error as consent.
- `decide(id, displayedVersion, decision)` rejects stale versions and calls the app’s write hook with `{ id, version, decision, decidedAt }`. Only call it after an explicit choice. Resolve the hook after saving, throw on failure. No history is kept unless the hook maintains it. Withdrawal and deleting records are independent actions.
- `retention(id)` returns null for no policy or `{ days, before }` using the current clock and 1–36500 whole 24-hour days. `purgeExpired` recomputes that cutoff and calls only `deleteBefore`. The app must delete strictly older rows, preserve boundary rows and schedule any recurring cleanup itself. `deleteData` only calls the full deletion hook. Both require explicit `{ confirm: true }` and return the hook’s nonnegative integer count with the collection ID and cutoff (null for full deletion). The flag does not prompt or authenticate anyone.
- `exportData(id)` copies the hook’s plain JSON value into `{ schema: 1, id, exportedAt, data }`. Avoid secrets, class instances and large payloads. The example’s store is unencrypted and limited to 512 KiB per key. The entire encoded save request must fit within 1 MiB. Handle cancellation and protect exported files separately.
- Concurrent calls on the same purpose or collection in one instance reject while busy. Serialize other writers, including the example’s search handler, and coordinate across windows in your app. Hooks can partially succeed before throwing. Check actual data after errors. The plugin cannot verify erasure, find backups or copies, enforce retention independently or establish legal compliance.

## Tests and license

Run `./capillary plugin test registry/community/capillary/privacy/1.0.0` from the SDK root for offline tests. MIT, see LICENSE.
