# Publishing a release

[Sign a release](signing.md) on the appropriate platform. Add `--publish` to upload after signing, or publish the existing JSON receipts later. Only the explicit publishing commands use hosting credentials. Keep receipts and signing output together in a trusted directory. A SHA-256 match detects a changed file, but anyone who can replace both the receipt and the download can provide a matching hash.

## Try a local directory

From the SDK checkout, after signing Ink 0.1.0, preview a Mac release without writing to the destination.

```sh
./capillary publish examples/ink \
  --receipt examples/ink/.capillary/distribution/Ink-0.1.0-macos-arm64.json \
  --provider local --destination "$HOME/Downloads/ink-site" --dry-run
```

Remove `--dry-run` to copy the files. Repeat `--receipt` with the Windows JSON path to publish both platforms together. Each receipt gets its files from its own directory. Use the project version, app ID, name and channel that produced the receipts. A dry run of `publish` verifies local inputs and displays the order of operations offline. Access to hosting and the current remote contents are checked only during a real operation.

To sign and publish in one step, use the following command on the signing host.

```sh
./capillary release examples/ink --publish --provider local --destination "$HOME/Downloads/ink-site"
```

The destination must be separate from the signing output. For automatic updates, first [configure a public HTTPS directory](updates.md). Serve the destination at that URL. The publishing tool checks the URLs in the receipts and feeds against the project. You control the mapping from storage to public URLs, including any CDN, redirects and content types. Verify it from a client before inviting users.

## Choose a provider

Use the same options for `release --publish`, `publish`, `history`, `promote` and `rollback`. Put nonsecret defaults in an optional user file at `~/.config/capillary/publish.json`. Command-line values take precedence. Here is an S3 example.

```json
{
  "provider": "s3",
  "destination": "s3://example-downloads/ink",
  "region": "eu-west-1"
}
```

The only accepted fields are `provider`, `destination`, `region` and `account_id`. Supply credentials through the publishing process environment or a CI secret store. Keep them out of the manifest, command line and profile. No provider runs project scripts.

| Provider | Example options | Requirements |
| --- | --- | --- |
| Local folder | `--provider local --destination /srv/downloads/ink` | Writable filesystem supporting hard links and atomic rename |
| Amazon S3 | `--provider s3 --destination s3://example-downloads/ink --region eu-west-1` | AWS access key and secret |
| Cloudflare R2 | `--provider r2 --destination s3://example-downloads/ink --account-id "$CLOUDFLARE_ACCOUNT_ID"` | R2 S3 API access key and secret, 32-character Cloudflare account ID |
| Custom HTTPS | `--provider custom --destination https://upload.example.org/ink` | `CAPILLARY_PUBLISH_TOKEN` for bearer authentication |
| GitHub Releases | `--provider github --destination example-org/ink` | `GITHUB_TOKEN` with repository contents read and write access |

For S3 and R2, install the optional dependency in the Python environment that runs Capillary.

```sh
python3 -m pip install 'boto3>=1.36'
```

Set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and, for temporary credentials, `AWS_SESSION_TOKEN`. Grant read and conditional write access to the release prefix, plus permission to distinguish absent objects from access errors. Configure public read access separately. The uploader uses a single PutObject per file and reads objects back for SHA-256 verification. Check object size limits and budget for read traffic.

A custom service must accept authenticated GET and PUT requests at `<destination>/<percent-encoded-filename>`. Return 404 for missing files and 200 with the original bytes and a strong quoted ETag for existing files. Enforce `If-None-Match: *` on creation and `If-Match` on replacement, returning 412 on conflicts. Return 200, 201 or 204 on successful writes. Persist the supplied Content-Type and Cache-Control. Redirects are refused to keep the token on the specified host.

GitHub uses a mutable rolling release tagged `stable`, `beta` or `nightly`. Reserve those tags for the app. Missing releases are created on the first upload, with beta and nightly marked as prereleases. Capillary checks GitHub's reported SHA-256 for each asset. Use app names without spaces because GitHub renames uploads. The stable channel can use `https://github.com/example-org/ink/releases/download/stable` as its update directory in a public repository. For multiple channels, map the public paths through a host that routes each channel to its matching release tag. Verify App Installer MIME types and range support. A GitHub feed swap uses two renames and can briefly return 404. If an interruption leaves a temporary asset, inspect the release before retrying.

## Stage, promote and recover

The default channel is `stable`. Local, S3, R2 and custom destinations use the given base directory for stable. Other channels append `/beta` or `/nightly`, just like the public update URLs. Use a consistent base directory across commands.

With the profile above and updates enabled, stage a beta release, inspect its history, then activate the staged feeds by record ID.

```sh
./capillary release examples/ink --publish --channel beta --stage
./capillary history examples/ink --channel beta
./capillary promote examples/ink "$STAGED_ID" --channel beta --dry-run
./capillary promote examples/ink "$STAGED_ID" --channel beta
```

Set `STAGED_ID` to the ID printed beside the stage entry. Staging makes versioned downloads visible immediately while holding back both feeds. Promotion publishes the original feed bytes on the same channel. To move a build from beta to stable, sign a stable release so the embedded update URLs and signed feed point to stable. For a gradual rollout on Mac, use the [Sparkle rollout settings](updates.md) at signing time. Windows App Installer has no equivalent phased rollout control.

To restore an earlier feed, select the ID of an earlier successful publication on that channel.

```sh
./capillary rollback examples/ink "$PREVIOUS_ID" --channel beta --dry-run
./capillary rollback examples/ink "$PREVIOUS_ID" --channel beta
```

**Rollback changes what the feed offers.** Clients already running a bad version generally need a higher fixed version. Keep every versioned download available for cached feeds. Rollback and promotion verify the selected record, its original URLs and hosted hashes. They affect only platforms included in the record. A dry run checks local history without contacting the service.

## Safety and retries

- Capillary snapshots and checks the complete artifact set before uploading. It publishes versioned ZIPs, DMGs, MSIX packages and deltas first, then changes feeds. Receipts stay private. An identical hosted file is reused. A conflicting versioned file stops the operation.
- Use one publisher at a time per destination. Feed changes across platforms are separate writes. After a partial failure, retry the **same operation with the same files**. Already matching feeds and downloads are reused. Rebuilding a signed version can change its bytes.
- Successful operations save feed bytes and hashes under `~/.local/share/capillary/publishing/`. The `history` command prints the path for the selected app, destination and channel. Back up this directory and persist it between CI runs. Restore it before switching publisher machines. A changed live feed or an existing feed without matching local history stops replacement. Inspect the host and restore trusted history before proceeding.
- Serve feeds with revalidation and downloads with immutable caching. Test the public URLs after each release. Storage verification cannot check separate CDN rules or prove that a device can install the update.

Run `python3 tests/publishing_test.py` for local and simulated provider coverage. The tests use disposable files and make no hosting requests.
