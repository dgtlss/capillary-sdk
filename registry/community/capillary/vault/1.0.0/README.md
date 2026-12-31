# Vault

Encrypted JSON documents and byte arrays for Capillary 1.5 web renderers on macOS and Windows. Requires Web Crypto AES-GCM, app-local files and macOS Keychain or Windows Credential Manager. Unsupported renderers and denied operations fail closed. There is no plaintext storage mode.

## Usage

Review the plugin, then run this from the SDK root with your project path.

```sh
./capillary add @capillary/vault ./Notes --trust
```

Merge `{"services":{"secure":true,"fs":true}}` into `capillary.json`. Grant `permissions: [.Secure, .FileSystem]` only to a trusted window in `src/main.blood`. Installation leaves these settings unchanged. Rebuild and use an ES module at the root of your web assets.

```js
import { vault } from "./capillary-plugins/@capillary/vault/index.js";

const notes = vault("notes");
await notes.set("draft", { title: "Trip", tags: ["summer"] });
const draft = await notes.get("draft");
await notes.setBytes("attachment", new Uint8Array([0, 1, 255]));
const bytes = await notes.getBytes("attachment");
await notes.rotate("draft");
await notes.remove("attachment");
```

Namespaces and IDs start with a lowercase ASCII letter and accept up to 63 lowercase letters, digits, underscores or hyphens. Use opaque IDs. Each ID holds one JSON value or one byte array. Both getters return `undefined` for a missing file and reject a type mismatch. JSON null is preserved. Supply JSON-compatible values to `set` because normal `JSON.stringify` conversions apply. Validate the schema after reading. The limit is 720 KiB per record before encryption, measured in UTF-8 for serialized JSON, to fit the 1 MiB bridge request. Byte writes snapshot their input.

## Keys and recovery

- Every write uses a fresh 256-bit random AES key, a 96-bit random IV and a 128-bit GCM tag. The version, path, random key ID and data type are authenticated. The versioned file in `Files/vault/ns-<namespace>/record-<id>.json` contains metadata and base64 IV and ciphertext with tag. The key lives under `vault.<namespace>.<id>.<key-id>` in the OS secure store.
- Writes, rotations and removals authenticate an existing record first. A missing key or damaged file rejects the operation. Preserve both stores and investigate before recovering from a trusted backup. A missing file looks like an unused ID.
- `rotate(id)` rewrites a record under a fresh key without changing its value. `remove(id)` deletes the file then its key. Both return false for a missing file and true on success. Each replacement stores and reads back its new key before atomically replacing the file, then removes the prior key. These stores have no shared transaction. An interruption or lost reply can leave extra credentials or an uncertain outcome. Reopen the record before retrying. The plugin keeps potentially live keys on ambiguous failures.
- A rejected `VaultCleanupError` means the file change **already succeeded** and removal of the old key failed. Its `credential` property identifies that old entry. Investigate the secure store before deleting anything. Keys for previous versions are normally retired, so an old file alone is insufficient for restore. Keep the app ID stable.
- Route writes through one window in one app instance. Calls per record are serialized within the module and also use Web Locks where available. Separate processes or webviews with distinct lock managers can race, lose updates or leave credentials behind.

## Security limits

This protects the contents of copied files when the keys remain private. Names, types, sizes and timestamps remain visible. Deletion, rollback and backups are outside the protection provided. Any script with the grants can read keys and files across namespaces. Keys and plaintext pass through renderer memory. Keep untrusted scripts, debugging and sensitive logging out of that window. Other applications running as the same Windows user may access generic credentials. No secure erasure, hardware binding, password recovery or protection against a compromised app or OS is provided.

## Tests and license

Run `./capillary plugin test registry/community/capillary/vault/1.0.0` from the SDK root with Node 22 or newer. Offline tests use real Web Crypto and disposable in-memory services. MIT, see [LICENSE](LICENSE).
