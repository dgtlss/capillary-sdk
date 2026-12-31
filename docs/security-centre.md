# Security Centre

Open a project in [Capillary Studio](studio.md) and choose **Security Centre** in the sidebar. **Overview** and **Releases** also link to the latest result. Opening the view starts no scan.

```sh
./capillary studio examples/ink
```

## Choose a scan

Choose the OWASP Advisor review profile for the next scan. **desktop** covers the base checks, **connected** adds networked app checks and **sensitive** includes the connected checks plus additional safeguards for sensitive data. Warden always uses the production policy in Studio.

- **Static scan** reads local project files and review records without executing project code. Start here for an unfamiliar project. Window grants remain unknown, even if you previously inspected this app.
- **Inspect & scan…** asks for native confirmation before running `capillary inspect --json`. Check the app name and folder. Continue only if you trust the project to execute its Blood configuration with your account’s access. Cancelling preserves the current result. Inspection leaves Designer drafts unchanged.

Studio uses the SDK’s bundled plugin catalog for both scans. The Security Centre does not contact a live registry, change project source, grant permissions or sign a release.

## Review the result

Choose a report in the release readiness panel. Use Tab to reach controls, Left or Right to switch reports, Home or End to jump to the first or last report, and Enter or Space to expand a finding or review.

- **Warden** lists findings by severity. Expand a row for the rule, affected path, explanation and suggested fix. Filter by severity or choose **New** when a comparison has new findings.
- **Windows** shows the permissions and commands declared by each inspected window. Compare these with the configured services. A service setting alone cannot establish which windows can use it. Use **Edit window drafts** to prepare a change, apply it to the project source and inspect again.
- **Plugins** lists versions, requested permissions, verification results and relevant findings. Verification covers installed files, the lock digest and publisher verification in the bundled catalog. A verified release can still have advisories. **Inspect locked plugins** opens Studio’s [plugin inspector](studio.md#inspect-components-and-plugins).
- **OWASP Advisor** shows recorded status, expiry, guidance, OWASP Top 10 and applicable ASVS references, plus related Warden rule IDs. Verified coverage uses all checks as its denominator, including N/A. A passing automated scan cannot verify a manual review.

Record a decision with `capillary owasp review` from the project folder. Supply the displayed check ID, matching profile, status (`verified`, `failed` or `na`), owner, evidence reference and expiry date. For example, after reviewing the authentication boundary, replace the sample details with your own.

```sh
capillary owasp review AUTH-1 --profile desktop --status verified \
  --owner "App team" --evidence "Review ticket 42" --expires 2027-06-30
```

Scan again to read the saved decision. Studio omits owner names, evidence text and raw inspection output from the Security Centre report. The CLI can include review details, so check exported reports before sharing them.

## Interpret release readiness

| Status | Meaning |
| --- | --- |
| Not scanned | No current result is available. |
| Checks failed | Warden found a high or critical issue, or an Advisor check failed or expired. |
| Needs review | The checks above passed, but window inspection, plugin verification or an Advisor decision is missing. |
| Checks passed | Warden passed its threshold, windows were inspected, listed plugins were verified and all Advisor checks are verified or marked N/A. |

Readiness summarizes a snapshot. Lower-severity findings may remain. Review signing, artifact integrity and platform-specific distribution requirements separately. The status does not prevent signing or certify the app.

## Compare scans

Studio compares Warden finding fingerprints with the last successful scan of the same mode. Static and inspected scans have separate baselines. Each new result replaces its mode’s baseline. **Resolved** means the finding no longer appears. A change-only warning, such as a newly added grant, can disappear on the next unchanged scan even if the grant remains. Review the current permissions directly.

Scan again after edits. A project refresh clears the displayed result but retains comparisons for the same app ID. Changing projects, changing the app ID or closing Studio clears the baselines. Studio accepts up to 128 KiB of inspector JSON and 256 KiB of projected security report data. For larger reports or comparisons across sessions, use `capillary warden audit --profile production --json --output warden.json` and supply the saved file with `--baseline` on a later scan.

## Verify the integration

From the SDK checkout, run the launcher tests and the native webview smoke test. The smoke test uses temporary fixtures, cancels native approval and runs static scans.

```sh
python3 -m unittest discover -s studio/tests -p test_security_centre.py
python3 studio/tests/security_smoke.py --minimum --appearance dark
```
