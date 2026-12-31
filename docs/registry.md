# Public registry and community templates

For SDK 1.2, [browse plugins](https://usecapillary.com/plugins), [install a scoped package](plugin-manager.md), [create a plugin](plugin-authoring.md) or [submit one for review](plugin-registry.md). Studio shows package details and requested permissions before you install from the CLI. The earlier built-in and registry commands remain available.

Capillary 1.1 ships with an offline copy of the [public catalog](../registry/index.json). Browse the [sources on GitHub](https://github.com/dgtlss/capillary-sdk/tree/main/registry) before you install anything. The CLI only contacts a registry when you supply an HTTPS index.

```sh
capillary registry list
capillary registry list --kind plugin
capillary registry list --kind template
capillary registry list --json
capillary registry check
```

`check` reads every indexed file, checks its SHA-256 and validates the package and project manifests. It runs no project code. Use [plugins](plugins.md) for the five official integrations or [Blood packages](ecosystem.md#install-a-reviewed-package) for libraries such as paging and backoff.

## Create an app from a community template

Review the whole directory, including Blood, renderer code, window grants and smoke script. The two starter submissions are maintained by the SDK project. Both work offline with the web renderer on macOS, Windows and Linux.

| Source | What to try | Window access |
| --- | --- | --- |
| [scratchpad 1.0.0](../registry/templates/scratchpad/1.0.0) | Type a draft, save with the native menu and reopen the app. Save before closing. | `.Storage` for unencrypted app-local JSON |
| [focus 1.0.0](../registry/templates/focus/1.0.0) | Start a 25-minute session, pause, resume and reset with the native menu. Closing the app ends the session. | None |

```sh
capillary registry new scratchpad@1.0.0 MyPad --id dev.example.mypad --trust
cd MyPad
capillary inspect
capillary test
capillary smoke
capillary dev
```

Use `capillary registry new focus@1.0.0 MyTimer --trust` for the timer. Choose a fresh directory. The CLI checks the source bytes before writing, uses the directory name or `--name` as the display name, sets the app version to `0.1.0` and generates local bridge declarations and ignore rules. It derives a local ID if you omit `--id`. Choose an ID you control before distribution. The generated app is yours to edit. Recreating it from the same index in another directory lets you compare changes.

## Review a public revision

Use the SDK's bundled copy for offline builds. To use a newer public snapshot, choose a reviewed commit, obtain the SHA-256 of its exact index bytes independently and pin both. In a trusted checkout at that revision, run `shasum -a 256 registry/index.json` or `(Get-FileHash registry/index.json -Algorithm SHA256).Hash.ToLowerInvariant()` in PowerShell.

```sh
# Set COMMIT and INDEX_SHA256 from the reviewed checkout.
INDEX="https://raw.githubusercontent.com/dgtlss/capillary-sdk/$COMMIT/registry/index.json"
capillary registry list --index "$INDEX" --sha256 "$INDEX_SHA256"
capillary registry install files@1.1.0 --index "$INDEX" --sha256 "$INDEX_SHA256" --trust
capillary registry verify files@1.1.0 --index "$INDEX" --sha256 "$INDEX_SHA256"
```

Run the last two commands from an existing project. All source URLs are relative to that index. HTTPS requires a lowercase digest and rejects redirects, credentials, query strings and fragments. You can also pass a local index path. A matching digest establishes which bytes you received. Review the publisher and code separately. Anyone can publish their own index with identical names.

## Submit a community template

1. Follow the [contribution guide](../CONTRIBUTING.md) and start from a copy of [Focus](../registry/templates/focus/1.0.0) in `registry/templates/NAME/VERSION/`. Use a new lowercase identifier and a three-part release version. Keep published versions unchanged.
2. Include `capillary.json`, `src/package.blood`, `src/main.blood`, `web/index.html` and `tests/smoke.js`. You can include `README.md`, additional flat Blood files in `src/` and local HTML, CSS and JS in `web/`. Use lowercase ASCII file stems starting with a letter, with digits and underscores allowed. Web stems may also contain hyphens. Use `title: "Original"` in Blood and `<title>Original</title>` in HTML, matching the name in the manifest, so project creation can rename the window.
3. Use only the access your example needs. Include an offline smoke test covering a real interaction. Keep credentials, links, generated files, dependency folders and install scripts out of the directory. Run builds in a disposable generated project so the submission stays clean.
4. Generate the entry below from the SDK root. Substitute your directory, GitHub username and description. Repeat `--platform` for each supported system. Paste the printed object into the `templates` array in [registry/index.json](../registry/index.json), then run the remaining checks. Regenerate hashes after any source edit.

```sh
./capillary registry template-entry registry/templates/mytimer/1.0.0 \
  --author myusername --description "Run a local countdown." --platform macos
./capillary registry check
./capillary registry new mytimer@1.0.0 ../TimerReview --trust
./capillary test ../TimerReview
./capillary smoke ../TimerReview --minimum
python3 tests/registry_public_test.py
```

5. [Open a pull request](https://github.com/dgtlss/capillary-sdk/compare) with the versioned folder and index edit. Include a short demo, licence information, why each grant is needed and which platforms you verified. Reviewers can reproduce the entry, inspect every indexed file and run the same checks. Merged sources are available from that GitHub revision and in subsequent SDK snapshots.

## Catalog format

The website and the CLI can consume the same UTF-8 [index](../registry/index.json). Format 2 has a numeric `format` and three arrays named `packages`, `plugins` and `templates`. The 1.1 reader also accepts [format 1 Blood indexes](ecosystem.md#use-a-private-index). Use the index bundled with an older SDK for that SDK's CLI.

Every entry has `name`, `version`, `description` and `files`. The key `name@version` is unique across the catalog. The description is printable text up to 240 characters. Render it as text. Each file key is a path under the directory below and its value is the lowercase SHA-256 of the exact file bytes. Keep LF endings. Each index or source file is limited to 1 MiB, with up to 64 files and 4 MiB total per entry.

| Array | Directory relative to the index | Additional fields |
| --- | --- | --- |
| `packages` | `NAME/VERSION/` | None |
| `plugins` | `plugins/NAME/VERSION/` | `platforms`, `settings` and `permissions` arrays |
| `templates` | `templates/NAME/VERSION/` | `platforms` array and GitHub `author` |

Platform IDs are `macos`, `windows` and `linux`. Each plugin ships a single `index.js`. The CLI validates the requested settings and grants against its built-in integration definitions. Additional native integrations require SDK review and implementation. A template includes its own manifest and window declarations. Read them before trusting it.

## Test the registry

```sh
python3 tests/registry_test.py
python3 tests/plugins_test.py
python3 tests/registry_public_test.py
node --test tests/registry.test.mjs
CAPILLARY_TEST_REGISTRY=1 python3 tests/registry_public_test.py
```

The final command builds and runs disposable apps in a desktop session. On macOS and Windows it also checks service denials, SQLite, files, a suppressed notification and the menu event path. The Node tests use a simulated HTTPS service and credential store for session handling.
