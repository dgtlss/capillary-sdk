# Automatic updates

Configure one HTTPS directory per app and release channel. Capillary generates the update files during [signed releases](signing.md). The native updater handles downloads and installation. You can keep the same Blood handlers and web UI. No update server process, JavaScript package, renderer permission or startup request from app code is required.

| Platform | First install | Future updates |
| --- | --- | --- |
| macOS 15+ on Apple Silicon | Drag the signed app from the DMG to Applications | Sparkle checks the signed feed, downloads the ZIP and normally installs when the app quits |
| Windows x64 with App Installer | Open the hosted `.appinstaller` file and install | Windows checks the feed and installs newer signed MSIX versions in the background |
| Windows portable ZIP or Linux | Extract the archive | Manual replacement |

Apps shipped before enabling updates need a one-time manual upgrade. People using the portable Windows ZIP can stay on that path or switch to App Installer. Back up user data before switching installation formats. Windows may virtualize storage for packaged apps.

## Configure once

Pick an HTTPS directory you control. Use a URL that devices can reach directly without credentials, query strings or a login page. The location below is an example. From the SDK checkout on your signing Mac, run the following for Ink.

```sh
./capillary updates https://downloads.example.org/ink/stable examples/ink
```

The command updates `examples/ink/capillary.json`. It creates or reuses a per-app Sparkle Ed25519 key in the login Keychain under the account `capillary.dev.capillary.ink`. The first run downloads [Sparkle 2.11.2](https://github.com/sparkle-project/Sparkle/releases/tag/2.11.2) and verifies its pinned SHA-256 digest. Capillary verifies the cached archive again on use. Keep the private key backed up securely. Losing it can require a manual reinstall for existing users.

Commit the manifest with its `updates.url` and `updates.macPublicKey` fields. A Windows build can use that same file. For Windows-only projects, use the following command in a Windows x64 developer shell. It sets just the URL. Run setup again on the Mac before adding Mac releases.

```powershell
.\capillary.cmd updates https://downloads.example.org/ink/stable examples\ink
```

Setup does not deploy files or contact the configured site. Leave out `updates` to disable the feature. Only `release` includes automatic updates. `build`, `package`, `run`, `dev` and `smoke` keep their existing behavior, even when a feed is configured.

## Ship each version

Increase the three-part version in `capillary.json`. Keep the app ID, publisher and URL stable. Configure [Developer ID and notarization](signing.md#release-a-zip-and-dmg-together) or [Windows code signing](signing.md#automate-windows-releases), then run the usual command on each target system.

```sh
./capillary release examples/ink
```

```powershell
.\capillary.cmd release examples\ink
```

Look in `examples/ink/.capillary/distribution/` or specify `--output-dir PATH`. The JSON receipt records the feed URL and SHA-256 hashes. Capillary writes files locally. It prints the upload order and leaves publication under your control.

For example, version 0.1.1 of Ink produces the following update files.

| System | Upload first | Publish last at the same location |
| --- | --- | --- |
| macOS | `Ink-0.1.1-macos-arm64.zip` | `dev.capillary.ink.xml` |
| Windows | `Ink-0.1.1-windows-x64.msix` | `dev.capillary.ink.appinstaller` |

Upload the files unchanged. Serve each feed under its stable filename with short cache lifetimes or revalidation. Keep old versioned downloads available for clients with cached feeds. Avoid replacing downloads for an existing version. Fix a bad release by publishing a higher version. A different channel URL affects newly installed builds. Existing clients still check their original location until updated.

Publish the DMG separately for first-time Mac installs. On Windows link directly to the HTTPS `.appinstaller` file, for example `https://downloads.example.org/ink/stable/dev.capillary.ink.appinstaller`. Opening a standalone MSIX or extracting the portable ZIP does not enroll a device in this feed. Use a static host that supports HTTP byte ranges and accurate Content-Length. Configure these content types.

| Extension | Content type |
| --- | --- |
| `.xml` | `application/rss+xml` |
| `.zip` | `application/zip` |
| `.appinstaller` | `application/appinstaller` |
| `.msix` | `application/msix` |

## What users see

On Mac, **Check for Updates…** runs an immediate check from the application menu. **Automatically Update** controls background checks and downloads. Checks are enabled by default on a six-hour schedule while running. Sparkle can ask for authorization or offer a restart if an update has been waiting. Normal quit still goes through the app’s shutdown handler.

On Windows, the [App Installer policy](https://learn.microsoft.com/windows/msix/app-installer/update-settings) requests a nonblocking check on launch if six hours have elapsed, plus a background task managed by Windows. Users can reopen the hosted App Installer file to check manually. Windows 10 version 1903 or later, the App Installer component, a trusted publisher and permission to install signed apps outside the Store are required. Local policies, connectivity and power settings can affect timing.

## Trust and testing

- The Mac host embeds Sparkle only for opted-in releases. Capillary signs its nested code before the outer bundle. It signs the final ZIP and XML feed separately with the app’s update key. Sparkle requires a signed feed bound to the bundle ID and verifies the ZIP before extraction. A missing or mismatched Keychain entry stops the release. Keep the published XML byte-for-byte intact.
- On Windows the SDK needs MakeAppx and SignTool. Capillary packages the verified binaries and resources, signs and timestamps the MSIX, verifies the package and compares its payload to the staged app. The HTTPS App Installer descriptor names the package, version, architecture and certificate subject. Windows verifies the signed package. Keep the publisher subject stable when renewing certificates. The app ID must fit in 50 characters. Each version component must be 0–65535 without leading zeroes. Capillary appends a fourth zero.
- Keep hosting credentials and signing material outside the app. The renderer cannot change update URLs or trigger installation. Treat your hosting account as sensitive and protect the update feeds from unauthorized changes.
- Run `python3 tests/updates_test.py` for portable checks. On a Mac, `./tests/macos-signing.sh --updates` uses a disposable identity and update key, serves a signed feed on loopback, checks discovery from an older test host and rejects altered files. The [Windows Ink workflow](signing.md#test-the-signed-ink-zip-on-windows) signs, installs and upgrades two local MSIX versions on a disposable VM.
- Before launch, use a separate test ID and staging URL. Install version A from its DMG or hosted App Installer file. Publish version B’s download first, then its feed. Check for an update, quit and reopen, confirm the new version and verify that saved data survived. Also check startup offline. Keep the test feed separate from production.

## Channels and release notes

The stable channel uses the configured URL exactly. Beta and nightly append `/beta` and `/nightly`. Choose a base such as `https://downloads.example.org/ink` for a new app. If you already use `/ink/stable`, its beta URL becomes `/ink/stable/beta`. The corresponding output directories are `.capillary/distribution/`, `.capillary/distribution/beta/` and `.capillary/distribution/nightly/`. An explicit `--output-dir` overrides the final directory. Channels share the app ID, data and signing identity. Use a separate app ID for side-by-side installs.

From a project Git checkout with a previous tag, prepare the next patch.

```sh
capillary version patch
capillary notes --from v1.0.0 > changes.md
capillary release --channel beta --notes changes.md --dry-run
```

Review the Markdown before including it. Notes are public application data. Supply UTF-8 up to 64 KiB. The installed app and local receipt include the text. Sparkle receives a plain-text description so markup cannot run code. Remove `--dry-run` to sign. With a [configured publisher](publishing.md), add `--publish --stage` to upload downloads and hold the feed for promotion. Use [coordinated releases](multibuild.md) to collect both platforms from the same commit.

## Phased and differential updates

```sh
capillary release --notes changes.md --rollout-hours 24 \
  --delta-from .capillary/distribution/Ink-1.0.0-macos-arm64.zip
```

Run this example on the signing Mac with the previous trusted Capillary ZIP. Sparkle spaces automatic rollout groups by the supplied interval in hours, measured from the feed item's publication date at signing. Zero disables phasing. Staging a signed feed for several days can consume the delay. Sparkle controls manual checks.

The SDK verifies the old app's signature against the new app's signing requirement, ID, feed and public key. It requires a lower version. It creates a BinaryDelta patch, applies it to a temporary copy, verifies the rebuilt code signature and compares contents. The feed includes the signed delta alongside the full ZIP. Upload both before the feed. Other installed versions use the full archive. Omit `--delta-from` if a patch is unnecessary.

Windows manages differential MSIX delivery. App Installer has no phased rollout setting. Use a separate channel or hold the feed with `--stage`. With `--platform all` only the Mac job receives the rollout interval.

## Custom update controls

Grant `.Updates` to the window with the check button. The button can request a check only for a release built with updates enabled. Local builds report a null provider. Other UI can read the installed release's notes and channel without a grant.

```js
const updates = capillary.updates;
const button = document.querySelector("#check-updates");
document.querySelector("#version").textContent =
  [capillary.app.version, updates.channel].filter(Boolean).join(" · ");
document.querySelector("#changes").textContent = updates.notes ?? "";
button.hidden = !updates.provider;
button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    await updates.check();
  } catch (error) {
    document.querySelector("#status").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
```

The `sparkle` provider opens the native check UI. The `appinstaller` provider opens the fixed HTTPS App Installer URL using the Windows default handler. The user may need to open the downloaded descriptor. Portable builds can use this link to switch to App Installer. A successful call means the request was handed to the system. Installation and any required confirmation remain native.

## Cloud rollout and recovery

To participate in percentage delivery with [Capillary Cloud](server.md), add `"cohorts": true` inside the configured `updates` object and ship this client before enrolling the next candidate. The signed macOS host persists a random integer from 0 to 99 in user defaults and sends it in the Sparkle HTTP headers. Leave the option off for ordinary static hosting. Windows App Installer and older clients receive the baseline until full promotion. Separate signed beta and nightly channels can target earlier Windows adopters.

Test the baseline before staging. Configure a trusted health monitor to report sequential observations to the server if you want automatic feed rollback. Feed rollback preserves the previous signed bytes for future checks. Clients already running a problematic build need a newer corrective release. Preserve both sets of artifacts and keep feed caching disabled.
