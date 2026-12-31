# Publish and review plugins

Use the [plugin directory](https://usecapillary.com/plugins) to inspect packages before installation. The [manager](plugin-manager.md) and Studio read the same catalog offline from your SDK. Installing the SDK includes the catalog sources. Your app receives only the plugins in its resolved dependency graph.

## Submit a public plugin

1. [Create and test a plugin](plugin-authoring.md) under a scope you control. Include an appropriate licence, public HTTPS repository, instructions for each supported platform, example code and tests. Keep credentials and local data outside the package.
2. Commit the source. Run `capillary plugin check` from that exact checkout. Save the printed package digest.
3. [Submit on the website](https://usecapillary.com/plugins#submit) or run `capillary plugin publish` and open the resulting review link. Check the public text, add the immutable source commit, scope ownership, digest, test results and any changes in permissions. Submit the issue on GitHub. A GitHub account is needed for that final step.
4. Maintainers review scope ownership, licence, dependencies, native code, data flows, permission rationale and compatibility before including a version. Keep the same version unchanged during distribution. Use a new version for fixes.

Submission does not grant access to the SDK or publish code automatically. The verified badge on the website identifies the reserved `@capillary` scope distributed from the SDK repository. Community packages are labelled separately. A review cannot guarantee safe behaviour. Inspect the source, including transitive dependencies. The [build guide](plugin-build.md) explains why window grants and helper processes have different security boundaries.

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

The generator only reads and validates source. Commit the package and regenerated catalog together. Include reviewed releases in the next SDK snapshot and refresh the website from the same checkout. The [source catalog](../registry/catalog.json) can also be served independently with a trusted SHA-256 pin.

For a vulnerable release, coordinate a fix through the [private reporting channel](https://github.com/dgtlss/capillary-sdk/security/advisories/new). Once disclosure is appropriate, add a record with `name`, exact `version` and actionable `message` to [the advisory list](../registry/advisories.json) for each affected release. Regenerate the catalog. Publish a corrected version and preserve the original digest so existing locks remain auditable.
