# Deploy Capillary Cloud

SDK 1.1 adds a managed release workflow to the [self-hosted server](server.md). You operate one origin, database and dashboard for a trusted team. It supports multiple apps and channels with a single administrator and publisher role across the instance. Use separate instances for separate trust boundaries. This SDK provides no hosted account, fleet of signing machines or payment service.

## Start locally

Inject distinct random `CAPILLARY_ADMIN_TOKEN` and `CAPILLARY_PUBLISH_TOKEN` values with your secret manager. Follow the [token requirements](server.md#start-on-loopback). Run from the SDK root.

```sh
./capillary server --cloud --data-dir "$HOME/.local/share/capillary/cloud"
```

Open <http://127.0.0.1:8787/> and sign in with the admin token. **Rollouts**, **Builds** and **Usage** are enabled. **Diagnostics** requires `--crashes`. Adoption, configuration and licensing remain independent switches. All management data comes from the bearer-protected `GET /v1/admin/overview`. No desktop client needs an operator credential.

## Install on a Linux host

The [systemd unit](../server/capillary-cloud.service.txt) uses a dynamic unprivileged user, a private state directory, the system Python 3 interpreter and loopback port 8787. Use a current systemd distribution with Python 3.9+ and SQLite 3.24+. Place a trusted, root-owned SDK at `/opt/capillary`. Only the server and tools trees are needed for the direct entry point. Keep both read-only for the service account.

From that directory, as the host administrator, install the unit and an editable copy of the example rates.

```sh
install -d -m 0755 /etc/capillary-cloud
install -m 0644 server/pricing.json /etc/capillary-cloud/pricing.json
install -m 0644 server/capillary-cloud.service.txt /etc/systemd/system/capillary-cloud.service
```

Provision `/etc/capillary-cloud/tokens` as a root-owned mode 0600 environment file using the host secret manager. Put one `NAME=value` assignment per line for the two required tokens. Generate a separate random 64-character hexadecimal value for each. An independent monitor can use a third `CAPILLARY_HEALTH_TOKEN`. Keep these out of deployment logs and command arguments. If you choose to collect crash summaries, add `--crashes` to the installed unit's `ExecStart` before starting.

```sh
systemd-analyze verify /etc/systemd/system/capillary-cloud.service
systemctl daemon-reload
systemctl enable --now capillary-cloud.service
curl --fail --silent --output /dev/null http://127.0.0.1:8787/
```

Put a [TLS proxy with request limits](server.md#put-https-in-front) in front. Restrict dashboard, admin API, publisher PUT, `POST /v1/builds` and health access to trusted networks. Do not expose the loopback origin. Avoid recording request headers or bodies. Back up [the stopped service](server.md#operate-and-recover) including `/var/lib/capillary-cloud` and keep publisher history separately. Upgrade with a backup because startup enrolls existing feeds and adds tables. A missing, damaged or oversized existing unenrolled baseline prevents Cloud startup. Repair it before enabling Cloud.

## Host signed updates

1. Configure the [native updater](updates.md) to use an HTTPS base such as `https://downloads.example.org/releases/ink`. The publishing destination must match. Use the custom provider and your publisher credential on a trusted coordinator.
2. Publish a known-good baseline for each platform and channel. **The first publication at a new feed path is live.** Cloud enrolls it automatically. Existing feeds are enrolled on startup without resetting active rollouts. Every changed feed starts at 0% after that. The origin rejects attempts to overwrite a versioned download with different bytes or unenroll a managed feed.
3. Publish the next version with a new package name. Review the candidate and baseline digests in **Rollouts → Feed details**. Use **Adjust** for a canary percentage, then move to 100% or **Roll back**. Default native updaters without cohort headers see the old feed until 100%. See [cohorts, recovery and health checks](server.md#stage-and-release-an-update). Staging controls discovery. Anyone with a package URL can download it.
4. When using publisher `--stage`, first promote the publication on the coordinator. That sends the feed to Cloud and begins the separate server rollout. After server rollback reconcile the coordinator's history before publishing another version.

A restart without `--cloud` stops usage metering, build registration and Cloud's package replacement guard. Existing feed percentages persist. Starting with `--rollouts` alone permits manual removal of eligible policies. Starting with neither option freezes enrolled feeds.

## Link remote signing jobs

Use the [multibuild setup](multibuild.md#set-up-once) with a protected default branch, independent approval and isolated signing runners. The existing coordinator dispatches the fixed workflow and verifies the downloaded artifacts. Keep signing identities on those machines. Run from the SDK root with a trusted app project. This example assumes a Mac coordinator and a remote Windows build of Ink 1.0.0 with updates configured.

```sh
./capillary release /path/to/ink --platform all --publish \
  --provider custom --destination https://downloads.example.org/releases/ink

python3 server/register_build.py \
  --destination https://downloads.example.org/releases/ink \
  --receipt /path/to/ink/.capillary/distribution/Ink-1.0.0-windows-x64.json
```

Register each **remote** receipt after the feed reaches the origin and before replacing it. Use the same base destination for beta and nightly. The helper derives the channel subdirectory and checks the receipt's feed URL against the explicit destination before sending the publisher token. The helper checks the standard signing metadata and file list locally. It posts only app ID, version, channel, platform, source commit, workflow run ID, release directory and file hashes to `POST /v1/builds`. Signing identifiers and the full receipt stay local.

The server compares every listed hash against its stored publisher versions in one transaction. A match records the run and returns 200. Retrying identical metadata for that run is safe. Changed metadata or missing or mismatched hosted artifacts return 409. **Builds** shows the latest 100 registrations and whether the publisher feed still matches. Registration records remain in the private database across restarts for deduplication. The server trusts the publisher's run attribution and does not independently verify GitHub, notarization or signatures. It cannot dispatch jobs, execute submitted code, accept signing keys or revoke installed versions.

## Send a crash report

Only enable `--crashes` when ready to accept **public** submissions. Rate-limit the endpoint. Review the [CLI summaries](server.md#accept-crash-summaries) locally or use the [desktop Cloud client](server.md#desktop-cloud-client) after showing the user the proposed report and asking for consent.

```js
// Supply the reviewed event and the user's decision from your app.
async function submitReviewedCrash(client, event, approved) {
  return client.crashes([event], {consent: approved});
}
```

For example, a macOS event can be `{"date":"2026-06-02","cause":"EXC_BAD_ACCESS","version":"1.2.0"}`. No request occurs unless consent is exactly `true`. The client constructs fresh records with a valid day, a [known platform cause](../tools/diagnostics.py) or `unknown`, and an optional numeric version. It adds the app ID and platform from the desktop runtime. It drops all extra event fields, including messages, paths and stacks. The server independently rejects unknown keys and invalid batches. Send 1–100 events per call. The method resolves to `false` without consent, `true` after HTTP 204 and rejects on errors. There is no background capture, retry or deduplication.

**Diagnostics** lists up to 100 issues ranked by recent receipt count and a separate view by event day. The origin retains daily crash aggregates for 30 UTC days. Anyone who can reach the collector can submit duplicates or fabricated reports. These reports never control rollout health. Proxy logs and backups have separate retention policies.

## Preview monthly usage

**Usage** shows the current UTC calendar month across all apps. Only activity observed while Cloud is enabled counts. The dashboard and the admin overview's `usage` object use the same estimate. The following [sample rates](../server/pricing.json) are illustrative. They create no invoices, charges or service limits.

| Metric | Included each month | Example USD rate above allowance |
| --- | ---: | ---: |
| `bytes` | 10 GiB | $0.08 per GiB |
| `requests` | 100,000 | $0.02 per 10,000 |
| `crashes` | 1,000 events | $0.10 per 1,000 |
| `builds` | 5 registrations | $1.00 per remote run |

Copy the JSON file and pass `--pricing /path/to/pricing.json`. Supply all four keys. Each entry has integer `included` in raw units (bytes, requests, events or runs) from zero through 2⁵³−1 and integer `cents` per rate unit from zero through 1,000,000. Restart to apply rates to the entire current month's observed usage. Each line prorates the amount above its allowance and rounds half up to a cent. For example, 13 GiB produces a $0.24 transfer estimate at the sample rates. Monthly counters are separate from 30-day analytics and older months are pruned on startup and daily.

Public GET bodies written by the origin count once per successful response, including range requests and feeds. Publisher checks, HEAD, 304, failed responses and cache hits elsewhere are excluded. Crash events count separately even in a batch. Builds count once per newly registered workflow run regardless of job length. These counters omit infrastructure, storage and external runner costs. A process failure after a transfer can lose its count. Public traffic can inflate estimates.

## Verify offline

```sh
python3 -m unittest discover -s server -p 'test_*.py'
node --test tests/cloud.test.mjs tests/modules.test.mjs
```

These checks use disposable credentials, local HTTP in place of the TLS terminator, simulated build receipts and a mock desktop transport. Validate the actual proxy, platform signatures, trusted runners and installation on staging devices before production.
