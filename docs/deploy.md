# Capillary Deploy

Capillary 1.3 coordinates three remote builds from a trusted workstation and publishes their verified downloads and update feeds to your [Capillary Server](server.md). You supply the GitHub repository, isolated signing runners, HTTPS domain and server. The SDK creates no hosted account, provisions no infrastructure and charges no fees. Your providers may charge for runners, signing, storage or traffic.

From the app directory, preview the release offline.

```sh
capillary deploy
```

The default plan needs no credentials and makes no requests. **Only `--apply` contacts GitHub or the release server.** The setup command `--install-workflow` writes a local file. Add `--dry-run` to preview that write.

## Set up a download domain

1. Set distinct random `CAPILLARY_ADMIN_TOKEN` and `CAPILLARY_PUBLISH_TOKEN` values in your server's secret manager. Follow the [server setup](server.md#start-on-loopback) for storage, token requirements and backups. Start the origin with `capillary server --cloud`. The server listens on loopback. It records usage estimates locally. There's no billing integration.
2. Point your domain's DNS to your HTTPS reverse proxy and install a trusted TLS certificate. Follow the [proxy guide](server.md#put-https-in-front). Preserve the path prefix, request headers and exact file bytes. Route public GET and HEAD under `/releases/`. Bypass shared caching on authenticated requests, update feeds, `InRelease` and `Packages`. Permit publisher PUT under `/releases/` and POST to `/v1/deploy/preflight` and `/v1/deploy` from the trusted coordinator. Restrict `/v1/admin/` to administrators and `/v1/health` to your monitor. Keep authorization headers and request bodies out of logs.
3. Reserve an empty directory per app, for example `https://downloads.example.org/releases/ink`. Use this exact base even for beta or nightly. Keep other publishing tools out of the directory. The server adds no redirects or login challenges to public downloads.

Use a dedicated server per trust boundary. An operator token can access the entire instance. Supply only the publisher token for publication and only the admin token for health and rollout commands. Keep both off the runners, out of source control and out of desktop apps.

## Prepare the three runners

Follow the [multibuild isolation and approval steps](multibuild.md#set-up-once) with the **Deploy** workflow below. Protect the default branch and the `capillary-signing` environment. Require independent review. Restrict the signing runner group to this workflow on that branch, away from pull requests and forks. Signing machines execute project code. Install the same trusted SDK version outside the checkout on every runner and set `CAPILLARY_SDK`. Use each runner's standard OS label plus `capillary-signing`.

| Runner | Configure under the runner account | Result |
| --- | --- | --- |
| macOS arm64 | [Developer ID and notarytool](signing.md), release defaults and the original Sparkle key in the Keychain | Signed, notarized and stapled app and DMG, ZIP and signed Sparkle feed |
| Windows x64 | [Code-signing certificate and timestamping](signing.md), release defaults, x64 developer environment, MakeAppx | Signed binaries, portable ZIP, signed MSIX and App Installer feed |
| Linux amd64 | [Debian installer dependencies](installers.md), dpkg-deb, GnuPG and gpgv | Debian package, Packages index and signed APT InRelease metadata |

On Linux, set `CAPILLARY_DEB_MAINTAINER` to a public maintainer identity such as `Ink Team <packages@example.org>`. Set `CAPILLARY_APT_FINGERPRINT` to the 40-hex primary fingerprint for a dedicated signing key available to the runner's GPG agent. Configure noninteractive signing securely. Back up keys separately. Export the **public** key in binary OpenPGP format, verify its fingerprint independently and distribute it through a trusted channel to the coordinator and Linux clients. The coordinator needs Git, authenticated GitHub CLI and `gpgv`. Give it a dedicated public keyring containing only that repository's trusted key.

From a checkout on the signing Mac, [configure updates](updates.md) and create the workflow.

```sh
capillary updates https://downloads.example.org/releases/ink
capillary deploy --install-workflow
```

For percentage delivery on macOS, add `"cohorts": true` inside `updates` before shipping the first release. Review and commit the manifest, built web assets and generated [workflow](../tools/deploy-workflow.yml). Keep `.capillary/` ignored. Push to the protected default branch. Deploy checks the committed workflow against the installed SDK template and binds it to one project path. Use a supported web or hybrid project with a three-part MSIX-compatible version. Native-only apps currently exclude the required updater configuration.

## Publish from the coordinator

Set the publisher credential through your secret manager. Run these commands from the clean app checkout. The explicit HTTPS base must match `updates.url`.

```sh
URL=https://downloads.example.org/releases/ink
RING=/trusted/ink-archive-keyring.gpg
capillary deploy --url "$URL" --keyring "$RING" --apply
```

Use `--repo owner/repository` to override Git origin. Use `--channel beta` or `--channel nightly` consistently for separate subdirectories. Approve each protected job after checking the requested commit. The coordinator dispatches macOS, Windows and Linux in sequence, even when one matches the local machine. Each job has a default 5,400-second wait, adjustable with `--build-timeout`.

The coordinator verifies workflow identity, commit, run IDs and artifact digests. It checks the [native receipts and feeds](multibuild.md#verification-and-recovery), verifies the APT signature against your keyring and checks the index and package hashes. Native signing and notarization verification happen on trusted runners. GitHub retains the uploaded run artifacts for up to three days under the template's policy.

**The first publication is live.** Versioned downloads are public as soon as uploaded, including during staging. After read-back verification, the server activates all three feed pointers and records the builds in a single transaction. A changed release starts at 0%. Failed publication can leave unreferenced files, but a failed transaction cannot switch just one of the feeds. A reused version, unfinished rollout, stale feed revision or conflicting download stops publication.

Share the printed DMG URL with Mac users and the HTTPS `.appinstaller` link with Windows users. Sparkle and App Installer handle future [automatic updates](updates.md). The portable ZIP and standalone MSIX do not enroll Windows users in the feed.

### Linux updates

Install the verified public keyring as a readable file at `/etc/apt/keyrings/ink.gpg`. Add this line to a dedicated APT sources list on a compatible amd64 Debian-based system.

```text
deb [arch=amd64 signed-by=/etc/apt/keyrings/ink.gpg] https://downloads.example.org/releases/ink/ ./
```

Run `apt update` and install the lowercased app ID, for example `apt install dev.capillary.ink`. APT verifies InRelease, the Packages index and the package digest. Existing system upgrade policy controls installation. For unattended updates, explicitly allow this repository in the system's unattended-upgrades policy. Installing a downloaded DEB alone does not configure a source. Keep the original immutable downloads and by-hash indexes accessible.

## Review, promote or roll back

Load the admin credential and run against the same channel and project version. For the second and subsequent releases, review health before changing delivery.

```sh
capillary deploy --url "$URL" --health --apply
capillary deploy --url "$URL" --rollout 10 --apply
capillary deploy --url "$URL" --rollout 100 --apply
capillary deploy --url "$URL" --rollback --apply
```

Each change checks all three revisions and the candidate version. A 10% rollout serves the candidate to clients with persisted cohort values 0 through 9. App Installer, ordinary APT and Sparkle clients without cohort headers stay on the baseline until 100%. Use beta or nightly for earlier testing on those clients. Rollback restores the prior feed for future checks. It cannot downgrade installations or revoke public downloads. Ship a higher version for people who already installed the candidate.

For automatic rollback, provision a separate `CAPILLARY_HEALTH_TOKEN` on the server and an independent trusted monitor. Add `--threshold 3` to a positive rollout to arm each feed. Follow the [probe protocol](server.md) using the path, SHA-256, revision and next sequence from the returned feed records. Three consecutive failures restore that platform's baseline. Use `--rollback --apply` to restore the remaining platforms. Each new adjustment resets the probe sequence and disarms monitoring unless you specify the threshold again. Missing probes and public crash submissions never trigger rollback.

## Crash reporting and release health

Start the server with `--cloud --crashes --adoption` only if you want both optional collections. Rate-limit the public endpoints at the proxy. Review the [privacy allowlist](diagnostics.md) and ask the affected user before submitting anything. These commands review the local OS summaries, then explicitly send the current matching records.

```sh
capillary crashes --json
capillary crashes --send https://downloads.example.org/v1/crashes
```

For supported desktop clients, use the [consent-gated Cloud module](server.md#desktop-cloud-client). Deploy adds no background telemetry. The `--health --apply` JSON includes current feed revisions, run IDs, probe failures and 30-day counts for the selected app version. Disabled collections return `null`. Adoption is channel-specific. Crash summaries have no channel and reports without versions cannot be attributed to a release. Public submissions can repeat or be forged. Counts do not establish unique installations or a crash-free percentage.

## Recovery and local checks

After a failed upload, check `--health --apply` first. If the version did not activate, retry the publish command with `--resume` from the same checkout. Keep the verified files in `.capillary/deploy/CHANNEL/COMMIT/` private and intact. Resume rechecks the cached artifacts, trusted keyring, server revisions, repository, SDK and destination without requesting fresh signing jobs. After a failed build, check the printed run URL and stop any outstanding jobs before retrying. If immutable downloads conflict, investigate and issue a higher version.

Run `python3 tests/deploy_test.py` and `python3 -m unittest discover -s server -p 'test_*.py'` from the SDK root. Tests use simulated runners, disposable credentials and a loopback origin.
