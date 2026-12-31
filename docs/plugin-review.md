# Review a public plugin

Use a trusted SDK checkout for these checks. Treat the submission, its tests and the proposed changes to the publisher list as untrusted input. Keep credentials out of the review environment. The [publication guide](plugin-registry.md) covers author submissions and private registries.

## Establish who submitted the release

For a community release, the owner of the public GitHub repository opens an issue in [dgtlss/capillary-sdk](https://github.com/dgtlss/capillary-sdk/issues). The scope is the account’s lowercase GitHub login. This check supports individual GitHub users. An organisation member cannot submit as the organisation.

1. Use the exact issue title `[Plugin] @alice/demo@1.0.0`, substituting the package and version. The `capillary plugin publish` draft supplies this title and the package SHA-256.
2. Include the lowercase package digest and the full commit URL in the issue body. Put the URL on its own line, in the form `https://github.com/alice/demo/commit/<40-lowercase-hex-digits>`. The manifest’s repository field must use the canonical URL `https://github.com/alice/demo` with the spelling GitHub reports.
3. Check the issue history, repository, licence and maintainer details. Compare the account ID against earlier releases. Investigate any rename or ownership change before changing the registration. The following read-only commands use example names and issue numbers.

```sh
gh api --method GET repos/dgtlss/capillary-sdk/issues/123 --jq '.user | {login,id}'
gh api --method GET repos/alice/demo --jq '.owner | {login,id}'
```

Record the login and numeric ID once per scope in [publishers.json](../registry/publishers.json). Add one entry per release under that scope, preserving prior entries. This example shows the community entry to merge into the existing map.

```json
{
  "alice": {
    "login": "alice",
    "id": 123456,
    "releases": {
      "@alice/demo@1.0.0": {
        "issue": 123,
        "commit": "0123456789abcdef0123456789abcdef01234567"
      }
    }
  }
}
```

If the package lives below the repository root, add a `directory` field such as `"plugins/demo/"` beside `commit`. Use a relative path with a trailing slash. The reserved `@capillary` scope uses the SDK repository directly. Its owner must be `dgtlss`, GitHub account ID `32520453`.

## Check the release without running it

Place the proposed files under `registry/community/SCOPE/NAME/VERSION/` without the leading `@`. Compare the digest from `capillary plugin check` with the issue. Preserve all published versions byte for byte. Review the diff against the previous release and regenerate the catalog.

```sh
python3 tools/plugin_registry.py
python3 tools/plugin_scan.py
python3 tools/plugin_scan.py --github
```

The default scan works offline. It compares the catalog with the source trees, validates the publisher records used by the packages, and checks each version’s implementation and tests. For each active version and declared platform it runs the installer’s dependency resolver against this SDK version. It checks transitive constraints, cycles, platform compatibility, advisories and retirements. No package code is imported, built or run.

The optional `--github` check uses authenticated `gh api` GET requests to GitHub.com. It checks the repository owner and ID, the issue author, title, commit URL and package digest. It verifies the commit and compares every packaged file with the Git blob at that path, including tests and documentation. A missing file, symbolic link, truncated tree, failed API request or identity mismatch blocks review. Extra upstream files are outside this comparison. A matching account and commit do not establish that the code is safe.

Both commands accept `--json`. Exit status 0 means the checks passed, and 1 means the scan failed. The report includes `versions`, `resolutions`, `github`, `errors` and `review`. Review flags identify the first matching line per rule in each file, requested permissions and native helpers. Inspect dynamic code, process calls, network and filesystem access, external imports, data handling, and the test harness. Pattern matching can miss indirect calls and flag harmless examples. Resolve every finding manually. Suspected private keys and recognised GitHub token formats block the scan without printing their contents.

## Handle affected versions

Use [advisories.json](../registry/advisories.json) for disclosed security issues and [retired.json](../registry/retired.json) to withdraw an exact version from new resolutions. Both are arrays of objects with `name`, `version` and an actionable `message`. Keep the package and original digest for audits. An active graph that selects an advised version fails the scan, including when the root itself is advised. Retire affected releases and provide a safe version that satisfies dependants, or update those dependants too. Regenerate the catalog and rerun both checks.

Retired releases still receive source and publisher checks. They are excluded from installation and test execution. Report undisclosed vulnerabilities through the [private security channel](https://github.com/dgtlss/capillary-sdk/security/advisories/new).

## Run reviewed tests

Keep the GitHub token confined to the identity check. Use a disposable runner, read-only repository permissions, checkout with `persist-credentials: false` and no secrets or signing material in the test job. Run `python3 tests/plugin_official.py` only after review. It runs active releases on their declared platforms. Local runs cover SDK plugins. Community execution requires a GitHub Actions push to `refs/heads/main` in `dgtlss/capillary-sdk`. Other Actions events skip execution. The runner passes through selected toolchain settings and refuses a main push test step containing `GH_TOKEN` or `GITHUB_TOKEN`. This environment filtering provides no filesystem or network isolation.
