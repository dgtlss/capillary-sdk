# Review app security

Start with a static scan of a project you have on disk. From a trusted Capillary 1.5 SDK checkout, replace `Journal` with the path to your app. The three commands below work offline and run no app code.

```sh
./capillary warden audit Journal --profile production --json --output private/warden.json
./capillary owasp report Journal --warden private/warden.json --output private/review.html
./capillary sbom Journal --output private/app.cdx.json
```

Open the HTML file locally to filter the review or print all checks. Keep reports outside the app's web assets and source control. They can include component names, file paths and private review notes. A command can write a report and still return a failure. Check the exit status and the reported coverage.

## Before you ship

1. Run [Warden](warden.md) on the inputs you intend to ship. Check the generated frontend, plugin sources, update settings and signing evidence. Resolve each high or critical finding before release. The default threshold still allows medium findings, including missing window evidence.
2. On a **trusted** revision, run `./capillary warden audit Journal --profile production --inspect`. This executes the app's Blood configuration. Compare the commands and permissions in each window with the actions a user needs there. Save a reviewed JSON baseline and compare your next build with `--baseline`. For untrusted code, stay with a static scan or supply an independently prepared inventory.
3. Use [OWASP Advisor](advisor.md) to record test references, owners and expiry dates. Select the connected profile for networked apps. Review unknown checks before using `--require-complete` as a release gate. A Warden finding provides context for a manual decision. Only a reviewer can mark a check verified.
4. Open [Security Centre](security-centre.md) in Studio to compare scans. Confirm sensitive actions are authorized by trusted code. Check each target OS separately, including denied permissions, cancellation, suspend and resume. Validate the signed package through the platform's own tooling.

Warden and Advisor are developer tools inspired by the Laravel packages. Apps do not need PHP, a remote scanner or an extra runtime dependency. Passing these checks carries no compliance or safety guarantee.

## Run the checks in CI

```sh
capillary warden workflow
capillary warden workflow --output .github/workflows/security.yml
```

Review the generated workflow before committing it to your application. It checks out the versioned SDK and project in separate folders and runs isolated Python with read-only repository permissions. The SDK tag must exist on GitHub. For a fixed build, pin it to a reviewed commit. The workflow avoids running the app's configuration, package manager or build scripts. It keeps Advisor output in the runner's temporary directory.

A fresh checkout often omits built assets, installed plugin sources and local review records. Restore the required inputs from a trusted source before scanning. Keep confidential evidence away from pull request jobs. A new Advisor review starts with all checks unknown. On a trusted release runner, restore the review records and add `--require-complete`. Always check Warden's result separately.

## Inventory release inputs

`capillary sbom` emits CycloneDX 1.6 JSON. It checks the local scoped plugins against the lock and includes their source hashes, licenses and dependency edges. Run it on a supported build host after restoring the plugins. Run `capillary audit --strict` separately to check the catalog and publisher status.

The report includes the SDK and records the Blood toolchain version as metadata. A root npm package-lock.json in format 2 or 3 adds a flat package inventory. Development-only copies are marked excluded. The command does not contact npm, read credentials from package URLs, infer which modules survived bundling or scan the final executable. Add separate evidence for external helpers, native libraries, other package managers and runtime downloads.

## Choose a security plugin

Run `capillary search --category Security`, then preview an install with `capillary add @capillary/redact --dry-run`. Read each plugin's usage guide and review dependencies before [installing](plugin-manager.md). Installation leaves window grants and services unchanged. Packages with no declared permissions still run as code in your page.

| Plugin | Use it for | Required access |
| --- | --- | --- |
| [Redact](../registry/community/capillary/redact/1.0.0/README.md) | Select safe diagnostic fields and limit error details. | None |
| [Audit Log](../registry/community/capillary/audit-log/1.0.0/README.md) | Keep a bounded event history and export JSON Lines. The app owns persistence. | None |
| [Permissions](../registry/community/capillary/permissions/1.0.0/README.md) | Show a settings panel backed by your app's enforcement hooks. | None |
| [Privacy](../registry/community/capillary/privacy/1.0.0/README.md) | Record consent versions and connect retention, export and deletion handlers. | None |
| [SBOM](../registry/community/capillary/sbom/1.0.0/README.md) | Create and compare component inventories in a renderer. | None |
| [Secure Clipboard](../registry/community/capillary/secure-clipboard/1.0.0/README.md) | Attempt to clear temporary copies. Other apps and clipboard history may retain them. | ClipboardRead and ClipboardWrite |
| [Vault](../registry/community/capillary/vault/1.0.0/README.md) | Encrypt local records with Web Crypto and OS-stored keys. | Secure and FileSystem |
| [Biometrics](../registry/community/capillary/biometrics/1.0.0/README.md) | Request a fresh local Touch ID or Windows Hello check. Windows policy can allow a PIN. | UserPresence |
| [App Lock](../registry/community/capillary/app-lock/1.0.0/README.md) | Lock an individual window after inactivity or sleep. | UserPresence and desktop power events |
| [OAuth](../registry/community/capillary/oauth/1.0.0/README.md) | Sign in through a system browser and HTTPS broker. | HTTP and Process |
| [Passkeys](../registry/community/capillary/passkeys/1.0.0/README.md) | Enroll or sign in through your WebAuthn relying party. | HTTP, Process and the OAuth plugin |

The first six plugins target macOS, Windows and Linux webviews. The last five target macOS and Windows. Read the [local presence boundary](user-presence.md) and [browser sign-in guide](security-auth.md) before designing an authentication flow. A renderer lock protects the displayed UI. Trusted application code must authorize each protected operation.
