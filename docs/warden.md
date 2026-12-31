# Warden release checks

Run Warden against your Capillary app before distributing it. It reads the project locally, uses the SDK's bundled plugin catalog and leaves the project unchanged unless you request an output file. The default audit runs no application, frontend, installer or plugin code. Use a trusted SDK outside the project.

From the SDK checkout, point the command at your project. Replace `Journal` with its directory.

```sh
./capillary warden audit Journal
./capillary warden audit Journal --profile production --json --output warden.json
./capillary warden report Journal --profile production --output warden.html
```

Both audit and report return a failing exit status for findings at or above `--fail-on`. The default is `high`, which also blocks `critical`. The other choices are `medium`, `low` and `info`. All findings remain visible. A passing gate can include missing evidence. Check coverage before relying on the result.

Build the production frontend first. For [scoped plugins](plugin-manager.md), check the lock and restore the reviewed sources before scanning. The checkout needs the actual packaged inputs, including generated frontend files and installed plugin directories that may be excluded from Git. Run `./capillary warden workflow` to review a starter GitHub Actions workflow. Supply missing inputs from a trusted build step and keep the SDK separate from the checkout.

## Window grants and changes

By default, Warden lists enabled services and locked plugin permission requests. It leaves `windows` empty and sets `coverage.windows` to `false`. To inspect grants, use an inventory from the same revision. The following first command executes the project's Blood `configure()` function. Run it only for trusted code. Keep the resulting file private.

```sh
./capillary inspect Journal --json > windows.json
./capillary warden audit Journal --inventory windows.json --json --output approved.json
```

Review the first result before adopting it as a baseline. For the next revision, generate a fresh inventory in your trusted build and compare the two releases.

```sh
./capillary warden audit Journal --inventory next-windows.json --baseline approved.json --json --output candidate.json
./capillary warden report Journal --inventory next-windows.json --baseline approved.json --output candidate.html
```

On a trusted local project, `--inspect` runs the inspector directly. Avoid this option on unreviewed pull requests. A precomputed inventory is caller-supplied evidence. Warden checks its structure and cannot prove its origin or freshness.

Keep the same app ID and policy profile for each comparison. Versions may differ. A baseline with inspected windows requires a current inventory. Without earlier window evidence, the first inventory establishes coverage and produces no new-window comparisons. Service and plugin comparisons still run.

Each finding has a stable rule ID, severity, project-relative path, explanation, fix and SHA-256 fingerprint of the rule, location and affected subject. The fingerprint excludes timestamps, matched asset contents and app versions. `changes.added` and `changes.resolved` list fingerprint differences, both empty without a baseline. Resolved means absent from this comparison. A change in evidence or a new baseline can remove a finding. Compare against a fixed reviewed baseline until you accept a change. Existing issues still count towards the gate.

## Rule reference

The `ci` profile runs these checks. The release-specific checks below are added by `production`.

| Rule | Severity | Evidence and response |
| --- | --- | --- |
| `W-LOCK` | High | Reconcile the manifest, lock, roots and transitive dependency graph. |
| `W-PLUGIN-TREE`, `W-PLUGIN-SOURCE` | High | Check for untracked, unsafe, missing or modified installed files. Preserve local edits before restoring. |
| `W-PLUGIN-HASH` | Critical | The locked digest differs from the bundled catalog. Review the exact sources before release. |
| `W-PLUGIN-UNKNOWN`, `W-PLUGIN-RETIRED`, `W-PLUGIN-ADVISORY` | High | Check absent catalog entries, retirements and applicable advisories with `capillary audit`. A private release can be absent from the bundled catalog. |
| `W-PLUGIN-PUBLISHER`, `W-PLUGIN-TARGET` | Medium | Review the publisher and compatibility with the current SDK and host. Recheck on the intended release machine. |
| `W-INVENTORY` | Info in CI, medium in production | Supply trusted window evidence to check grants. |
| `W-HELPERS` | Medium | Review the process allowlist, helper inputs and signing. |
| `W-INACTIVE-GRANT`, `W-UNUSED-SERVICE`, `W-SHARED-GRANT` | Medium | Review grants without enabled capabilities, capabilities without corresponding grants and sensitive permissions shared by windows. Confirm native uses before removing access. |
| `W-NEW-PERMISSION` | High for sensitive grants, otherwise medium | Review each new window permission against the baseline. Sensitive grants include Secure, SQLite, HTTP, FileSystem, Process, ClipboardRead and UserPresence. |
| `W-NEW-COMMAND`, `W-NEW-SERVICE`, `W-NEW-PLUGIN-PERMISSION` | Medium | Review additional commands, enabled services and plugin permission requests. A plugin request alone gives no window access. |
| `W-FRONTEND` | High | Check that the configured frontend exists, contains HTML and can be fully inspected within the limits below. |
| `W-CSP`, `W-DEV-CLIENT` | High | Move inline scripts, event handlers and styles into local files, bundle remote dependencies and remove development clients. |
| `W-CREDENTIAL` | Critical | Review possible private keys, tokens, credential assignments or sensitive file extensions. Revoke exposed credentials, remove them from the bundle and rebuild. |
| `W-UPDATES-INVALID` | High | Correct the HTTPS directory, optional Sparkle public key or update options using the [updates guide](updates.md). |

### Additional production checks

| Rule | Severity | Evidence and response |
| --- | --- | --- |
| `W-LOCAL-HTTP`, `W-LOCAL-UPDATES` | High | Review local destinations in the HTTP service allowlist and updater URL. No DNS lookup or request is made. |
| `W-SOURCE-MAP` | Medium | Review packaged source maps for application source and private build information. |
| `W-SIGNING` | Medium | No current stable Mac or Windows receipt was found in the default output directory. Review signing evidence separately for other locations, channels or Linux. |
| `W-RECEIPT` | High | Review unsafe or inconsistent stable receipt metadata, platform, signing fields, expected artifact names, hashes and feed URL. |
| `W-MANUAL-UPDATES` | Info | Document how users verify replacement builds when automatic updates are disabled. |
| `W-SPARKLE-KEY` | High with a Mac receipt, info when target unknown | Configure a public key on the Mac before shipping Sparkle updates. Windows-only App Installer updates need no Sparkle key. |

## Coverage and limits

- Warden reuses the SDK's offline lock and source verification, platform checks, bundled advisories and retirement data. A verified plugin matches installed sources, lock digest and a verified bundled entry. Review trusted code separately, including Blood packages, native helpers and frontend dependencies. For newer advisories or a private catalog, use the [registry audit](plugin-manager.md#catalogs-and-auditing).
- The host sends a CSP header. Pages need no additional meta tag. Warden parses HTML for common conflicts and searches visible frontend files and intact locked plugin renderer assets for common credential patterns. It skips dotfiles like the packager and skips web checks for the native renderer. It does not execute JavaScript, inspect archives or validate a final bundle. Static checks can miss encoded data or flag examples. Reports omit matched values and excerpts. Keep them outside the frontend because file paths and application identifiers can be private.
- Stable receipts in `.capillary/distribution/` provide metadata only. Warden does not contact update servers, open credential stores, hash downloads or verify signatures. Follow the [signing guide](signing.md) to verify the actual release and intended publisher.
- Use a stable checkout while scanning. Warden rejects linked or special input files and limits the manifest and each receipt to 1 MiB, the lock to 4 MiB and the dependency graph to 512 plugins. A tree can have at most 8,192 entries, 32 nested directory levels and 128 MiB of files. A web asset can be at most 32 MiB. Combined frontend and plugin renderer reads are limited to 128 MiB. The plugin format has additional limits. Treat incomplete inspection as a failed review.
