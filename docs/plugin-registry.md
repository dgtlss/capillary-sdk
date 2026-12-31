# Publish and review plugins

Use the [plugin directory](https://usecapillary.com/plugins) to inspect packages before installation. The [manager](plugin-manager.md) and Studio read the same catalog offline from your SDK. Installing the SDK includes the catalog sources. Your app receives only the plugins in its resolved dependency graph.

## Live registry

Use the signed registry for independent plugin releases. Studio can refresh it on request. The CLI uses the bundled snapshot unless you select a registry.

```sh
capillary search --registry live
capillary add @capillary/csv --registry live --dry-run
capillary add @capillary/csv --registry live
capillary audit --strict --registry live
capillary outdated --registry live
```

The SDK uses OpenSSH `ssh-keygen -Y verify` and [the public signing key](../registry/signers.txt) to authenticate the index. The signature covers the SHA-256 digest of the UTF-8 payload in the `capillary-registry-v1` namespace. Metadata expires after 180 days. Verification failures stop the operation. Search, audit and dry runs fetch metadata only. After approval the CLI downloads each needed package by digest and checks every file and the manifest against the reviewed plan. Builds still work offline.

The public directory shows served source downloads per release. Weekly counts include today and the previous six UTC dates. Retries and automated downloads can count. These are requests, not unique users. The registry stores daily totals by digest without client identifiers. Bundled installs, search and dry runs do not increment the totals.

## Submit a public plugin

1. [Create and test a plugin](plugin-authoring.md) under a scope you control. Include an appropriate licence, public HTTPS repository, instructions for each supported platform, example code and tests. Keep credentials and local data outside the package.
2. Commit the source. Run `capillary plugin check` from that exact checkout. Save the printed package digest.
3. [Submit on the website](https://usecapillary.com/plugins#submit) or run `capillary plugin publish` and open the resulting review link. Check the public text, add the immutable source commit, scope ownership, digest, test results and any changes in permissions. Submit the issue on GitHub. A GitHub account is needed for that final step.
4. Maintainers review scope ownership, licence, dependencies, native code, data flows, permission rationale and compatibility before including a version. Keep the same version unchanged during distribution. Use a new version for fixes.

Submission does not grant access to the SDK or publish code automatically. The reserved `@capillary` scope comes from the SDK repository. The [publisher checks](plugin-review.md) bind community scopes to GitHub accounts. A review cannot guarantee safe behaviour. Inspect the source, including transitive dependencies. The [build guide](plugin-build.md) explains why window grants and helper processes have different security boundaries.

## Host a catalog

A registry is one static UTF-8 `catalog.json` with metadata, source text and advisories. Use a separate registry directory, outside the source tree. To host a private registry, restrict reads at the web server and writes at the deployment layer. The CLI publishes into a directory you control. It never uploads a private package to a public service.

```sh
capillary plugin publish ./parity --registry ./team-registry --key "$SIGNING_KEY"
shasum -a 256 team-registry/catalog.json
```

Serve this file over HTTPS. Make the deployment copy readable by the service account and provide the SHA-256 pin through a trusted channel. The pin covers the complete catalog and changes with each update. The file size limit is 32 MiB. Use `capillary plugin login https://plugins.example.org/catalog.json` to save a read-only token on macOS or Linux. It is stored as plaintext in a mode 0600 file under `~/.config/capillary/registries`. Enter an empty value to forget it. For CI or Windows, set `CAPILLARY_PLUGIN_REGISTRY` to the exact URL and provide `CAPILLARY_PLUGIN_TOKEN` through a secret store. Redirects are disabled. Never put tokens in catalog URLs.

```sh
export CAPILLARY_PLUGIN_SIGNERS="$HOME/.config/capillary/allowed_signers"
capillary search --registry https://plugins.example.org/catalog.json --sha256 "$CATALOG_SHA256"
capillary add @team/parity --registry https://plugins.example.org/catalog.json --sha256 "$CATALOG_SHA256" --dry-run
```

Use OpenSSH with `ssh-keygen -Y` for package signatures. Keep the private key outside both directories. Each line of your trusted allowed-signers file contains a scoped package name, a space and its publisher’s OpenSSH public key. Obtain keys independently of the catalog. The signature covers the lowercase SHA-256 hex digest of the sorted, compact UTF-8 JSON file map under the namespace `capillary-plugin-v1`. That map includes the manifest, documentation, tests and implementation.

With `CAPILLARY_PLUGIN_SIGNERS` set, every entry in an external catalog must verify against its package identity. Without it, external entries are unverified even if the catalog claims a badge. The bundled catalog relies on the integrity of your SDK distribution. Check the release checksum. Run `capillary audit --strict` against the matching catalog after installation. Refresh your pin and audit regularly to see new advisories. Local builds verify locked bytes and do not fetch advisories.

## Maintain the public directory

Review the proposed source in a disposable environment without credentials. Never run untrusted tests as part of the intake process. After review, place the exact files at `registry/community/SCOPE/NAME/VERSION/`, omitting the leading @. Compare the package digest with the submission, confirm dependency availability and run the following checks in the SDK checkout.

```sh
python3 tools/plugin_registry.py
python3 tools/plugin_registry.py --check
python3 tests/plugin_registry_test.py
```

The generator only reads and validates source. Commit the package and regenerated catalog together. Run `python3 tools/plugin_scan.py --github` to check publisher evidence and dependency resolution. After all declared platform checks pass on main, maintainers can sign and publish the new registry independently. The next SDK snapshot includes the same sources. The [source catalog](../registry/catalog.json) can also be served independently with a trusted SHA-256 pin.

For a vulnerable release, coordinate a fix through the [private reporting channel](https://github.com/dgtlss/capillary-sdk/security/advisories/new). Once disclosure is appropriate, add a record with `name`, exact `version` and actionable `message` to [the advisory list](../registry/advisories.json) for each affected release. Regenerate the catalog. Publish a corrected version and preserve the original digest so existing locks remain auditable.

To retire a version, add its name, exact version and reason as a `message` in [retired.json](../registry/retired.json). Keep the original source for audit. The live service stops serving that version, new resolutions exclude it, and audit reports it. Existing local files remain in place. Release a replacement and update any constraints that still require the retired version.
