# Scoped plugins

Use a scoped name such as `@capillary/csv` for a versioned plugin. A plugin may contain renderer modules, Blood code, native helpers or a combination. The [built-in capabilities and local packages](plugins.md) still use names such as `sqlite` and paths such as `./lib/reading`.

## Find and review a plugin

These examples run the SDK checkout's CLI against a project named `Journal`. Omit the project argument when running the installed CLI from the app directory.

```sh
./capillary search csv
./capillary search --platform macos --category Productivity --verified
./capillary add @capillary/csv Journal --dry-run
```

Review the [CSV source](../registry/community/capillary/csv/1.0.0) and its [usage and settings](../registry/community/capillary/csv/1.0.0/README.md). Check each dependency too. The plan shows versions, publisher verification, repository, license, source size, SHA-256, code types and declared permissions. A verified publisher can still ship code that runs with your app's privileges. In particular, native code and Blood can run outside the renderer.

```sh
./capillary add @capillary/csv Journal --trust
./capillary plugins Journal
./capillary audit Journal --strict
```

Interactive installs prompt for confirmation. Noninteractive installs and upgrades that change the project require `--trust`. Installation runs no plugin code or hooks. It leaves service settings, allowlists, window grants and application source alone. A permission declaration describes what the plugin expects. Enable only the settings you need and grant access only to trusted windows. Use `./capillary inspect Journal` to check actual grants.

In a frontend entry module at the web root, import the module from the built web output.

```js
import { parse } from "./capillary-plugins/@capillary/csv/index.js";

const rows = parse("name,city\r\nAda,London");
```

The build stages the renderer in the output directory. The installed sources live in `Journal/capillary_plugins/capillary/csv/`. Keep the managed directory separate from your frontend and local Blood packages.

## Lock and restore

Commit both `capillary.json` and `capillary.lock`. The manifest holds direct requirements, for example `"plugins": {"@capillary/csv": "^1.0.0"}`. The lock records those requirements and the complete resolved graph, with exact versions, manifests and source hashes. Review lock changes alongside source changes. Anyone who can replace the lock and the installed sources can change the code used by an offline build.

You can ignore `capillary_plugins/` in version control. After cloning, restore from the same catalog or a catalog containing the identical releases.

```sh
./capillary install Journal --locked --trust
./capillary audit Journal --strict
```

`--locked` requires an existing lock that agrees with the project's requirements. It restores missing directories with the exact locked bytes and fails if a release is unavailable or its hash changed. A complete installation needs no registry access for locked restore or builds. Builds verify the local files, dependency graph, platform and SDK compatibility before using plugin code. If you intentionally edited the requirements, use `./capillary install Journal --dry-run` and then `./capillary install Journal --trust` to update the lock.

The manager refuses to replace edited files, unexpected contents, or linked paths. Save local changes outside the managed tree, move the affected plugin directory out of the way, then run the locked restore. To maintain a fork, publish it under your own scope and add it explicitly.

## Upgrade or remove

```sh
./capillary outdated Journal
./capillary update @capillary/csv Journal --dry-run
./capillary update @capillary/csv Journal --trust
./capillary update Journal --dry-run
```

`outdated` shows the installed version, what a compatible update would select and the latest registry release. Updating without a name considers the full graph. The resolver chooses one version per name, checks all incoming requirements, and tries earlier releases when dependencies conflict. It rejects cycles and incompatible platforms or SDK versions. The review shows added and removed permissions. Check the source before accepting an upgrade.

A new unversioned addition saves a caret range. To change a requirement, use `./capillary add @capillary/csv@1.0.0 Journal --trust` for an exact pin or pass `--version '~1.0.0'` after the project argument. A tilde allows later patches. A caret allows later releases within the same major for versions starting at 1. For `0.x` it keeps the first nonzero component fixed, so `^0.2.1` stays below `0.3.0` and `^0.0.3` selects only `0.0.3`.

```sh
./capillary remove @capillary/csv Journal --dry-run
./capillary remove @capillary/csv Journal
```

Remove imports and unused grants in your app separately. Removal works offline and prunes only dependencies that no remaining root needs. A dependency still required by another plugin stays installed.

## Catalogs and auditing

By default the CLI uses the SDK's bundled catalog. Select the [signed public feed](plugin-registry.md#live-registry) with `--registry live` for the latest reviewed versions and advisories. To select another catalog, pass the same registry options to search, add, install, outdated, update and audit. Local registries are directories containing `catalog.json`. HTTPS registries require a SHA-256 pin for the **catalog bytes** obtained through a trusted channel.

```sh
./capillary search --registry ./team-registry
./capillary search --registry https://plugins.example.org/catalog.json --sha256 "$CATALOG_SHA256"
./capillary audit Journal --registry ./team-registry --json
```

`audit` checks local integrity, compares each release with the selected catalog and reports matching advisories and requested permissions. Missing catalog entries, hash differences, broken installations and advisories give a nonzero exit status. `--strict` also fails for unverified publishers and unexpected paths in the managed directory. For a private registry with signed releases, set `CAPILLARY_PLUGIN_SIGNERS` to a trusted OpenSSH allowed-signers file with the scoped plugin names as identities. The catalog reader then requires valid signatures. Use a catalog covering all installed releases and refresh it to see new advisories.

`search`, `plugins`, `outdated` and `audit` support `--json` for scripts.
