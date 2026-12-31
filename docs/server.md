# Capillary Cloud · Self-hosted server

For the SDK 1.1 managed hosting workflow, see [Deploy Capillary Cloud](cloud.md). Run `./capillary server --cloud` with the two tokens below to automatically stage feed replacements, link remote build receipts and preview monthly usage. Crash collection requires a separate opt-in.

Run an optional, single-tenant origin for [published releases](publishing.md), staged updates, feature flags, remote configuration, download counts, version adoption, [crash summaries](diagnostics.md) and online device licenses. One instance can host several apps and channels. One publisher and one administrator have access across the whole instance. Desktop applications can still use ordinary static hosting without running this service.

## Start on loopback

Use a maintained Python 3.9+ interpreter with SQLite 3.24+ and a local disk. The service uses the standard library and imports the release and crash format definitions from this SDK checkout. No Blood compiler, Node runtime or third-party Python packages are needed for the server.

Provide two different random tokens for administration and publishing using the service manager's secret store. Each must be 32–512 printable ASCII characters without spaces. A password manager can generate 64 random hexadecimal characters for each. Keep tokens out of source control, command lines, URLs and shipped apps.

| Variable | Who needs it |
| --- | --- |
| `CAPILLARY_ADMIN_TOKEN` | Server and trusted dashboard operators |
| `CAPILLARY_PUBLISH_TOKEN` | Server and trusted release jobs using the custom provider |
| `CAPILLARY_HEALTH_TOKEN` | Optional third distinct token for the server and a trusted health monitor only |

After injecting the two required variables, start with release hosting and delivery counts.

```sh
./capillary server --data-dir "$HOME/.local/share/capillary/server" --port 8787
```

To also manage rollouts, publish settings and accept version reports, use this command instead.

```sh
./capillary server --config --adoption --rollouts
```

The direct entry point is `python3 server/main.py` with the same options. The service binds only to IPv4 loopback. Open <http://127.0.0.1:8787/> on that machine for local testing. The sign-in form is public. Dashboard data and changes require the admin bearer token, held in page memory until sign-out or reload. There is no cookie, persistent browser session or remote script. Rotate a token by updating the corresponding service secret and restarting the process. Update the publisher's secret at the same time when rotating its token.

| Option | Effect |
| --- | --- |
| `--data-dir PATH` | Dedicated private state directory. On POSIX an existing directory must be owned by the service user with mode 0700. On Windows protect it with an ACL. |
| `--port PORT` | Change the loopback port from 8787 |
| `--max-upload-mib N` | Cap each release upload, default 4096 MiB |
| `--cloud` | Manage all feeds, prevent versioned download replacement, accept build registrations and meter monthly usage |
| `--pricing PATH` | Load a [preview rate file](cloud.md#preview-monthly-usage) at startup with `--cloud` |
| `--crashes` | Enable unauthenticated POST to `/v1/crashes` and the reporting view |
| `--licensing` | Enable issuance, revocation and the device APIs |
| `--config` | Enable administrator-managed flags and settings and public reads by app ID |
| `--adoption` | Accept opt-in version reports and show 30-day counts |
| `--rollouts` | Enable per-feed staging controls and, with a health token, authenticated probes |

The optional features default to off. Cloud enables rollout management. Disabled endpoints return 404 after any required admin authentication. Disabling a feature leaves its existing records on disk. Restarting without either `--rollouts` or `--cloud` preserves enrolled feed percentages and blocks new versions there. It disables management and health processing. Removing the health token also stops automatic rollback. Check your service configuration and monitor after every restart.

All `/v1/admin/` requests require `Authorization: Bearer <admin token>`. The dashboard uses `GET /v1/admin/overview` for its data. Send API POST requests as uncompressed `application/json` with Content-Length, at most 64 KiB. Bad credentials return 401 on bearer-protected endpoints. Clients should reject redirects, use HTTPS outside loopback and keep sensible defaults when the origin is offline.

## Put HTTPS in front

Use one dedicated host with a valid TLS certificate. Run one service process as an unprivileged account under a supervisor with automatic restart. Keep the SDK read-only and the writable data directory outside every web root. Bind the proxy to the external interface and keep the origin on loopback. Use a private network or VPN for dashboard and publisher access when possible.

For example, the following nginx configuration assumes an existing TLS virtual host and certificates. Define the zones in the `http` block and put the remaining directives in the dedicated HTTPS `server` block. Adapt the limits to your traffic and storage. Route only this hostname to the origin.

```nginx
# http block
limit_req_zone $binary_remote_addr zone=cap_events:10m rate=10r/m;
limit_req_zone $binary_remote_addr zone=cap_auth:10m rate=30r/m;
limit_conn_zone $server_name zone=cap_origin:1m;

# TLS server block
client_max_body_size 64k;
client_body_timeout 30s;
limit_conn cap_origin 24;
limit_req_status 429;
proxy_http_version 1.0;
proxy_set_header Connection close;
proxy_set_header Host $host;
proxy_set_header Authorization $http_authorization;
proxy_request_buffering on;
proxy_cache off;
proxy_read_timeout 120s;
proxy_send_timeout 120s;
gzip off;

location /releases/ {
    client_max_body_size 4096m;
    proxy_pass http://127.0.0.1:8787;
}
location = /v1/adoption {
    limit_req zone=cap_events burst=5 nodelay;
    proxy_pass http://127.0.0.1:8787;
}
location = /v1/crashes {
    limit_req zone=cap_events burst=5 nodelay;
    proxy_pass http://127.0.0.1:8787;
}
location /v1/ {
    limit_req zone=cap_auth burst=10 nodelay;
    proxy_pass http://127.0.0.1:8787;
}
location / {
    proxy_pass http://127.0.0.1:8787;
}
```

Preserve `X-Capillary-Cohort`, authorization, conditional and range headers, Content-Length, content types, ETags and exact file bytes. Avoid redirects, response rewriting, compression and caching on authenticated requests. Restrict PUT, `/v1/admin/` and `/v1/health` to their trusted networks where possible. Request buffering can consume disk **before** the origin sees the token, so set proxy temporary storage quotas. Avoid logging credentials, request bodies and personal data. Check the proxy's own access logs and retention policy. The origin caps workers at 32, closes each connection after one request and uses a 30-second socket inactivity timeout. Size proxy limits to leave room for administration.

## Publish and manage files

Set the app's public [updates URL](updates.md) and publishing destination to the same HTTPS base. For example, use `https://downloads.example.org/releases/ink` for Ink. After signing, publish the receipt on the trusted machine.

```sh
./capillary publish examples/ink \
  --receipt examples/ink/.capillary/distribution/Ink-0.1.0-macos-arm64.json \
  --provider custom --destination https://downloads.example.org/releases/ink
```

Stable uses the base path. Beta and nightly append `/beta` and `/nightly`. Use [stage, promote and rollback](publishing.md#stage-promote-and-recover) from the publisher and keep its trusted history backed up. The server stores files and verifies write conditions. Signing and feed validation remain with the publisher and native updater.

- Public GET and HEAD serve active files under `/releases/`. A quoted SHA-256 ETag supports `If-None-Match`. A single byte range supports open-ended and suffix requests, `If-Range`, 206 and 416. Feeds revalidate. Versioned downloads use one-year immutable caching. Keep every published version URL unique.
- PUT requires the publisher bearer token, Content-Length, the [custom provider's](../tools/publish_hosts.py) exact Content-Type and Cache-Control, and either `If-None-Match: *` to create or `If-Match: "<current digest>"` to replace. Missing preconditions return 428 and conflicts return 412. Writes are atomic per path. Authenticated GET reads the stored bytes for verification, even when paused.
- The dashboard lists current paths, sizes, checksums and publication times. **Pause** makes future public origin reads return 404. **Resume** restores access. Replacement preserves the pause. Pausing a package referenced by a feed can break updates. Previously cached or downloaded copies remain available. Purge any CDN separately.
- Delivery shows 14 UTC days of public file and feed responses and bytes written by the origin. Each range counts once. HEAD, 304 and publisher checks are excluded. These counts cannot establish unique users or completed installations. Downstream cache hits are invisible. Traffic, adoption and crash aggregates are pruned at startup and daily to the last 30 UTC days. No request IP, user agent or device ID is collected for analytics.

Before production use, test a staging publication, a repeat publication and an actual installation on supported devices. For a published MSIX, check HEAD and a partial response from the external address.

```sh
curl -I https://downloads.example.org/releases/ink/Ink-0.1.0-windows-x64.msix
curl -i -r 0-9 https://downloads.example.org/releases/ink/Ink-0.1.0-windows-x64.msix
```

## Stage and release an update

In Cloud mode every feed stays enrolled. Skip manual enrollment and unenrollment below. New paths go live on first publication, and **all subsequent changes stage at 0%**. Use an isolated hostname for private test builds.

1. Start with `--rollouts`. Publish and verify a known-good baseline for each app, channel and platform. Under **Rollouts**, select **Enroll** beside the exact `.xml` or `.appinstaller` path **before** publishing the replacement. The first publication on a new path is always public. Managed feeds are limited to 1 MiB.
2. Upload the versioned downloads before the feed. The next distinct feed PUT stages the candidate at 0% in the same transaction as publication. If you also use the publisher's `--stage`, the feed only reaches the server when you promote it. Publisher reads and the **Releases** checksum reflect the candidate. The public URL still serves the baseline.
3. Under **Rollouts**, choose **Adjust**. Set 1–99 to test participating clients, 0 to hold or 100 to make the candidate available to everyone. **Pause** under **Releases** blocks public access to both versions. While a rollout is below 100%, a different PUT conflicts with HTTP 409. Finish it or roll back first.
4. **Roll back** restores the previous feed for public and publisher reads. Enrollment stays active. The next distinct publication stages a new candidate against the current baseline. **Unenroll** allows future updates to publish immediately and removes the rollback target. It requires a finished or rolled-back update, or a feed still awaiting its first candidate.

For macOS, set `"cohorts": true` inside `updates` before building a signed release to enable Sparkle cohort headers. Default Sparkle and Windows App Installer checks stay on the baseline until 100%. For a custom update client that can set headers, generate one random integer from 0 to 99 once per installation and persist it locally. Send its decimal value without leading zeros in `X-Capillary-Cohort` on each feed GET and HEAD. A 25% rollout serves the unchanged candidate bytes to values 0–24. All other requests receive the previous bytes. The server never stores the cohort. This header is self-selected, so treat the feed and package URLs as public. Keep the native signature and version checks.

For a test at 25%, compare ETags and Content-Length on either side of the boundary.

```sh
feed=https://downloads.example.org/releases/ink/dev.capillary.ink.xml
curl -I -H 'X-Capillary-Cohort: 24' "$feed"
curl -I -H 'X-Capillary-Cohort: 25' "$feed"
```

Enrolled feeds use `private, no-store` and vary by authorization and cohort. Bypass all shared caches for feeds. Rollback changes future discovery only. It cannot undo downloaded files, downgrade an installed app or rewrite a publisher's local history. Keep both versions' packages accessible. Ship a higher fixed version to clients that already installed the update.

**Reconcile publisher history after a server rollback.** The publisher blocks the next version when the origin differs from its last successful record. Use [history and rollback](publishing.md#stage-promote-and-recover) with the same destination and channel. Choose the trusted record for the restored baseline. Verify that every platform in that record should be restored before proceeding. On a matching feed the publisher verifies the downloads and records the rollback without rewriting the feed. A record spanning several platforms can also change other feeds. Use separate platform records when independent recovery is important.

### Automate management and guard against a bad release

For automation, read `rollouts` in the admin overview. POST `/v1/admin/rollout` with exactly the selected row's `path`, `sha256`, `revision` and an `action` of `enroll`, `set`, `rollback` or `remove`. Enrollment uses a null revision. Only `set` also requires integer `percent` (0–100) and `threshold` (0 for off, or 3–100 at a positive percentage). Success returns 204. An outdated digest, revision or invalid transition returns 409. Refresh before retrying.

For automatic rollback, provision `CAPILLARY_HEALTH_TOKEN` and use **Adjust** to set a positive failure threshold. Run a trusted external monitor on an independent schedule. For example, test the candidate's signed update on a canary device and report the result of each completed check. Ship no monitor credentials to app clients. Public crashes, traffic and adoption reports never change delivery.

After applying the percentage and threshold, copy the exact path, candidate digest and **new** revision from **Feed details** to the monitor. Use `Authorization: Bearer <health token>` on `POST /v1/health` with this shape, replacing both placeholders.

```json
{
  "path": "/releases/ink/dev.capillary.ink.xml",
  "sha256": "<candidate SHA-256>",
  "revision": "<current rollout revision>",
  "sequence": 1,
  "healthy": false
}
```

A valid signal returns 200 with `{"rolledBack":false,"failures":1,"sequence":1}`. Send the next consecutive sequence number for each probe. A healthy result clears the failure count. On the threshold failure, the origin rechecks the baseline's size and SHA-256, atomically restores it and returns `rolledBack: true`. **Rollouts** shows the outcome. A damaged or missing baseline returns 503 and leaves the feed and sequence unchanged. Pause the feed and recover the baseline from backup.

Replayed, skipped, paused, disarmed or stale signals return 409. Stop and reconcile with the operator if a response is lost. New publications and every **Apply rollout** reset the sequence, failures and revision. Enable the guard for each new release and update the monitor before resuming probes. Alert separately if probes stop arriving. The server has no built-in scheduler and silence counts as neither success nor failure.

## Publish flags and remote configuration

Start with `--config`. Open **Configuration → Configure app**, enter the manifest app ID, then use **Add flag** and **On** for boolean switches. Supply a flat JSON object for settings. Choose **Publish settings**. Edit the same app to toggle or remove values. Publishing empty objects clears the previous keys.

An administrator can also POST the following body to `/v1/admin/config`. Revision 0 creates an app. Later writes replace both maps and must supply the current revision. The server increments it on success (204) and rejects conflicts (409).

```json
{
  "appId": "dev.capillary.ink",
  "revision": 0,
  "flags": {"fastSearch": true},
  "config": {"pageSize": 25, "welcome": "Welcome to Ink"}
}
```

Each map accepts up to 100 names beginning with an ASCII letter and continuing with letters, digits or underscores, up to 64 characters. `constructor` and `prototype` are reserved. Configuration values may be strings up to 1,024 characters, booleans or finite numbers of magnitude below 2⁵³. The two stored JSON maps together may occupy up to 32 KiB after escaping.

**All values are public.** Anyone can GET `/v1/config/dev.capillary.ink` without authentication. A 200 returns the same shape with the current revision. Unknown apps and disabled configuration return 404. Never include credentials, personal information or executable code. Enforce permissions and entitlements independently.

A trusted client can fetch on demand, accept only known keys of the expected type and fall back to bundled defaults. This Python example uses a fixed HTTPS host and ignores redirects. It makes no request until the application calls the function.

```python
from contextlib import closing
from http.client import HTTPSConnection, HTTPException
import json

def ink_settings():
    app = "dev.capillary.ink"
    defaults = (False, 20)
    try:
        with closing(HTTPSConnection("downloads.example.org", timeout=3)) as conn:
            conn.request("GET", "/v1/config/" + app)
            with conn.getresponse() as response:
                if response.status != 200:
                    return defaults
                raw = response.read(65537)
        if len(raw) > 65536:
            return defaults
        doc = json.loads(raw)
        if doc["appId"] != app:
            return defaults
        enabled = doc["flags"].get("fastSearch") is True
        size = doc["config"].get("pageSize")
        return enabled, size if type(size) is int and 1 <= size <= 100 else 20
    except (HTTPException, OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
        return defaults
```

## Count version adoption

Start with `--adoption` only if you plan to collect these reports. Obtain consent before reporting. After a successful launch, send once per installed version and remember the last reported version locally. Never attach a device ID, account, license or token. Turning on this endpoint alone causes no app requests.

```sh
curl --fail --max-time 5 https://downloads.example.org/v1/adoption \
  -H 'Content-Type: application/json' \
  --data '{"appId":"dev.capillary.ink","platform":"macos","channel":"stable","version":"1.2.3"}'
```

This public POST accepts exactly those four fields. Use `macos`, `windows` or `linux`, a channel of `stable`, `beta` or `nightly`, and three or four dot-separated numeric components of one to six digits each. A valid report returns 204. Invalid fields return 400. The origin stores only daily UTC aggregate counts by those four values. **Adoption** shows up to 500 groups by report count with the latest reporting date over 30 days. Duplicates and invented reports can inflate totals. Use these counts to understand participation by version, never as proof of installations or release health.

## Accept crash summaries

Enable `--crashes` only after deciding who may submit and how to handle the data. Review the summary locally first. With user consent, send it once from the affected machine.

```sh
./capillary crashes examples/ink --json
./capillary crashes examples/ink --send https://downloads.example.org/v1/crashes
```

The endpoint accepts up to 64 KiB of JSON and 1–100 events per request. It accepts only the CLI's app ID, platform, day, optional numeric version and known cause fields, including `unknown`. An invalid event rejects the batch. Valid submissions return 204. **Diagnostics → By issue** groups reports by app, platform, version and cause. Compare the last seven UTC receipt days with the previous seven and the 30-day total. **By event date** shows up to 100 groups ordered by event day from the last 30 days of submissions. Counts include duplicate submissions. Anyone with access can submit invented events, so restrict the collector at the proxy where appropriate. No app sends automatically.

## Optional online device licensing

Start with `--licensing`. Under **Licenses**, issue a key for the app ID with a limit of 1–1000 devices. Save the key when shown and deliver it privately. Only a digest is stored. Revoke a lost key and issue another. Revocation also frees all associated devices.

Implement activation in your own trusted application code using an HTTPS client. Generate a random, persistent installation ID, for example a UUID. Keep it and the license key in protected local storage. Avoid hardware identifiers and account names. Send the following shape as an `application/json` POST body to each endpoint, replacing both placeholders.

```json
{
  "appId": "dev.capillary.ink",
  "key": "<issued license key>",
  "deviceId": "<random installation ID>"
}
```

| Path | Result |
| --- | --- |
| `/v1/licenses/activate` | 200 with `{"active":true}` for a newly allocated or existing seat. 409 when full. |
| `/v1/licenses/validate` | 200 with `{"active":true}` only for an active device. 403 for an inactive device. |
| `/v1/licenses/deactivate` | 200 with `{"active":false}` and the seat freed, safe to repeat |

Installation IDs accept 16–128 ASCII letters, digits, underscores or hyphens. Device digests are scoped per license. Invalid request shapes return 400. Unknown, wrong-app and revoked credentials return 403. The app must check responses, handle outages and decide when to revalidate. Server-side revocation takes effect on the next check. These APIs do not lock public downloads, prove hardware identity or add checks to existing apps.

## Operate and recover

Before upgrading from Server 2, stop the service and make a backup. Startup adds the new tables in place. Older servers ignore rollout policy and can expose a staged candidate. Restore the matching database backup if reverting the server software.

Back up the entire private data directory with the service stopped, including `server.sqlite3`, any WAL files and `blobs/`. Encrypt backups and test restoring them to a separate private directory with the same SDK version. Stop the service before restoring. Validate release hashes and the active license state after restoration. Back up the publisher's history separately.

Use a local filesystem supporting atomic rename and SQLite locking. Monitor free space for active downloads, temporary uploads and old revisions. The server retains superseded and orphaned blobs. They are inaccessible by digest over HTTP. Reclaim them only during offline maintenance after a backup, preserving every digest in `SELECT sha256 FROM files UNION SELECT baseline FROM rollouts`. Consider backup retention when deleting sensitive data. For large traffic volumes put a CDN in front of **public versioned files only** and bypass it for authenticated reads and writes.

Run the isolated tests from the SDK root. The suite uses disposable directories, fresh in-memory credentials and ephemeral loopback ports. It exercises the actual custom provider and diagnostics sender with HTTP substituted for the external TLS terminator. It also covers conflicting configuration updates, aggregate retention, staged publication, cohort ranges and ETags, replayed probes, rollback and restart recovery.

```sh
python3 -m unittest discover -s server -p 'test_*.py'
```

## Desktop Cloud client

Enable the chosen server features behind an HTTPS reverse proxy. In a macOS or Windows project, run `capillary modules`, add `"services": {"http": ["cloud.example.org"]}` to the app manifest, and grant only the requesting window `.HTTP`. Adoption also requires `.Storage`. Import the module in a local ES module. Constructing the client sends nothing.

```js
import {cloud} from "./capillary-modules/cloud.js";
const client = cloud("https://cloud.example.org");
try {
  const {flags, config} = await client.configuration();
  if (flags.fastSearch === true) enableFastSearch();
  if (Number.isInteger(config.pageSize) && config.pageSize >= 1 && config.pageSize <= 100)
    setPageSize(config.pageSize);
} catch {
  useLocalDefaults();
}
```

The client checks the app ID, revision, names and scalar types. Set application-specific bounds and safe defaults locally. Use flags for presentation and experiments. Never grant permissions or run code supplied by a configuration response.

For user-reviewed summaries, see [send a crash report](cloud.md#send-a-crash-report).

Call `await client.adoption({consent: true})` only after the user opts in. Pick one reporting window. Successful reports record the most recent version per channel locally. Duplicates can occur if storage is cleared, concurrent windows race or the response is lost. No installation ID accompanies these reports. Use `await client.license("validate", key, deviceId)` for an existing activation. The other actions are `activate` and `deactivate`. Keep keys in protected storage and handle rejected requests separately from successful deactivation. Never ship admin, health or publishing tokens in an app.
