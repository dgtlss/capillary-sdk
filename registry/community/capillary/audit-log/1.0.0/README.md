# Audit Log

Record a UTC timestamp, a fixed event name, an outcome and an optional reason label. Review recent actions in memory or export JSON Lines. The app controls persistence and deletion.

Supports the Capillary web renderer on macOS, Windows and Linux with SDK 1.5.x or a compatible later 1.x release. The plugin requires no services or permissions and installs no listeners.

## Usage

After reviewing the source, run this from the SDK root with your app in place of `./Reports`.

```sh
./capillary add @capillary/audit-log ./Reports --trust
```

Rebuild and import from a module at the web root. Record outcomes after the responsible part of your app has decided or completed the action.

```js
import { createAuditLog } from "./capillary-plugins/@capillary/audit-log/index.js";

const audit = createAuditLog(["report.export", "settings.change"], {
    reasons: ["policy", "storage"],
    capacity: 200,
    maxAgeMs: 24 * 60 * 60 * 1000
});

audit.record("report.export", "denied", "policy");
audit.record("settings.change", "success");
const recent = audit.entries();
const lines = audit.toJSONLines();
```

## Optional app-owned persistence

For a trusted window that already uses Capillary storage, the following functions can share the `audit` instance above. This example needs `.Storage` in the window's permissions in `src/main.blood`. No manifest service is needed. Call `loadHistory()` once **before** recording. Await each operation in order and use one writer per key.

```js
const key = "reports.audit.v1";

async function loadHistory() {
    const saved = await capillary.store.get(key);
    if (saved !== null) {
        audit.restore(saved);
        await saveHistory(); // Replace the stored copy after pruning.
    }
}

async function saveHistory() {
    await capillary.store.set(key, audit.entries());
}

async function forgetHistory() {
    await capillary.store.remove(key);
    audit.clear();
}
```

Call `saveHistory()` after changes and on the app's retention schedule. Surface read, validation and write failures. Stop on a failed load to avoid overwriting unreadable data. Failed writes can leave older data on disk. Capillary storage is unencrypted and shared with other windows granted storage access. Use a dedicated key and decide when to remove it, for example on sign-out. Clearing memory cannot delete saved copies, exports or backups.

## Settings and limits

- Configure 1–128 unique events and optionally up to 128 unique reasons. Labels start with a lowercase ASCII letter and contain up to 64 lowercase ASCII letters, digits, dots, underscores or hyphens. Choose fixed labels in code. Never derive them from user input, identifiers, credentials, paths or error messages.
- `record(event, outcome, reason?)` accepts `success`, `failure` or `denied` and returns a copy. Omitted reasons become null. Unknown labels and outcomes throw without recording. No free-text details or arbitrary metadata are collected.
- `capacity` defaults to 100 entries (1–1000), evicting the earliest inserted first. `maxAgeMs` defaults to seven days (1 ms to 365 days, whole milliseconds). Recording, reading, exporting and restoring drop entries at or beyond the age limit. `prune()` does this explicitly and returns the number removed. No timer runs while idle.
- `entries()` returns independent copies in insertion order. `restore(snapshot)` replaces memory from a decoded array of up to 1000 entries after validating all labels, outcomes and canonical UTC ISO timestamps. Unknown properties are discarded. Invalid entries and future timestamps reject the whole replacement. Plan migrations before removing labels or changing snapshot formats.
- `toJSONLines()` returns one JSON object per line with a trailing newline, or an empty string. `clear()` empties memory. Reloading loses unsaved entries.

Timestamps come from the renderer's wall clock. Clock changes can affect expiry and restoration. Events and saved data can be modified or lost. This local history provides no integrity, identity or delivery guarantees. Use an authoritative service when independent evidence is required.

## Tests and license

From the SDK root run `./capillary plugin test registry/community/capillary/audit-log/1.0.0` offline. The tests use Node.js and require no webview.

MIT.
