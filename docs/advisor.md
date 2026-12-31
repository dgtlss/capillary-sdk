# OWASP Advisor

Use Advisor to track a desktop security review against a release. Each check includes a test suggestion, a reviewer, an evidence reference and an expiry date. Advisor runs offline. It reads the app ID and version from `capillary.json` without loading app code, starting the renderer or opening evidence references.

Start from the SDK directory and replace `./Notes` with your project path.

```sh
./capillary owasp audit ./Notes
```

## Choose a profile

| Profile | Checks | When to use it |
| --- | ---: | --- |
| `desktop` (default) | 12 | Review sign-in boundaries, session cleanup, credentials, files, window grants, bridge inputs, navigation, outbound connections, diagnostics, updates and distribution. |
| `connected` | 18 | Add OAuth, server session lifetime, account isolation, transport security, interrupted operations and telemetry for an app with remote services. |
| `sensitive` | 23 | Add recovery, fresh authentication, deletion, field-level access, security alerts and release credential controls for high-impact operations or sensitive data. |

Each profile includes the earlier checks. **Answers are separate for each app ID and profile.** Keep the same `--profile` across review, audit and report commands. A new version of the same app inherits its answers. Revisit them when the implementation, platform or release process changes.

## Record evidence

For example, open a secondary window with fewer permissions than the main window. Verify that the host denies a privileged operation there, then save a reference to the test result. Use your own owner and expiry date.

```sh
./capillary owasp audit ./Notes --profile connected
./capillary owasp review BRIDGE-1 ./Notes --profile connected \
  --status verified --owner "Desktop team" --evidence "QA-182, build 341" --expires 2027-06-30
./capillary owasp audit ./Notes --profile connected --json
./capillary owasp report ./Notes --profile connected --output ./private/notes.html
```

| Status | Meaning |
| --- | --- |
| `unknown` | No answer exists for this app and profile. |
| `verified` | The reviewer recorded supporting evidence. Advisor does not validate the referenced test or artifact. |
| `failed` | The reviewer found a gap. Reference a reproducible test or a remediation ticket. |
| `na` | The check does not apply. Use the evidence field to document why and set a date to reconsider it. |
| `expired` | The answer was valid through its expiry date in UTC. JSON retains the previous decision in `recordedStatus`. |

Record only `verified`, `failed` or `na`. Each requires a printable single-line owner (up to 128 characters), evidence reference (up to 1,024 characters) and a real `YYYY-MM-DD` date. Repeat the review command to replace an answer.

Coverage counts current `verified` answers over **all** checks in the profile, including `na`. Audit and report return a failing exit status for `failed` or `expired` checks. Add `--require-complete` to fail on `unknown` too. A new project can pass the default policy with zero verified checks.

## Link a Warden audit

```sh
./capillary warden audit ./Notes --profile production --json --output ./private/warden.json
./capillary owasp audit ./Notes --profile connected --warden ./private/warden.json --json
./capillary owasp report ./Notes --profile connected --warden ./private/warden.json --output ./private/notes.html
```

Supply a schema 1 Warden audit for the same app ID and version. Check that the report came from the intended build. Advisor matches rule IDs to checks and includes the severity and fingerprint in each check's `warden` array. For example, `W-SHARED-GRANT` appears under `BRIDGE-1`. Use the fingerprint to locate the original finding. Unmapped references appear in `unlinkedWarden`.

Links apply only to the current invocation. They leave manual answers, coverage and Advisor's exit status unchanged. Run Warden's policy gate separately. Without a window inventory, `W-INVENTORY` reminds you to verify actual window grants.

## Protect review data

Only `owasp review` changes answers. It atomically replaces one local JSON file at `.capillary/advisor/app-<appId>/<profile>/<checkId>.json`. The latest write wins for that check. Malformed or mismatched records cause an error. Inspect and restore a trusted copy before retrying.

These files are plaintext and editable by anyone with write access. Keep them and exported reports private. Store ticket IDs or test run references. Advisor rejects some recognizable credential patterns, but others may pass through. Keep credentials, private payloads and customer data out of command arguments. New Capillary projects ignore `.capillary/` in Git. Back up the review directory separately and restore it from a trusted source for CI. A fresh checkout starts with unknown answers.

## Standards and scope

The `top10` field points to a related [OWASP Top 10 2025](https://owasp.org/Top10/2025/) risk category. The `asvs` array identifies related [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/releases/tag/v5.0.0_release) requirements. For example, `BRIDGE-1` relates to A01:2025 Broken Access Control and the principles of explicit function permissions and trusted enforcement in `v5.0.0-8.2.1` and `v5.0.0-8.3.1`. Desktop [update](updates.md) and [signing](signing.md) checks with no direct ASVS equivalent have an empty array.

These mappings offer context for manual review. Advisor covers a selection of topics and establishes neither ASVS conformance nor OWASP certification or endorsement.
