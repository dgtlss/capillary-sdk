# Project templates and the Blood package registry

## Start a project

Run `capillary new --interactive` and enter a directory, a template name or number, a display name and a reverse DNS app ID. Enter accepts the displayed default. Use a stable ID you control for a distributed app. Providing a path or flag skips the corresponding question. For example, the following command asks for the template and app name.

```sh
capillary new Journal --interactive --id dev.example.journal
```

For automation, use `capillary new Journal --template react`. Without `--interactive`, a directory is required and the default template is `counter`. The CLI refuses to overwrite an existing directory.

## Build a frontend

The four Vite templates implement the same tally. Blood owns the count and broadcasts changes from buttons and the native **Actions → Reset Tally** menu. A local JavaScript preview in `web/` makes the app usable immediately. Project creation runs no npm commands. For the framework version, review the source and lockfile, then use a recent Node.js LTS with npm. Run the build in the generated project.

```sh
capillary new Score --template svelte
cd Score
capillary smoke
npm ci --ignore-scripts
npm run build
capillary smoke --minimum --appearance dark
capillary dev
```

| Template | Editable UI entry |
| --- | --- |
| [vanilla](../templates/vanilla/ui/main.js) | `ui/index.html` and `ui/main.js` |
| [react](../templates/react/ui/main.jsx) | `ui/main.jsx` |
| [vue](../templates/vue/ui/Tally.vue) | `ui/Tally.vue` |
| [svelte](../templates/svelte/ui/Tally.svelte) | `ui/Tally.svelte` |

**Vite replaces the entire `web/` directory.** Keep edits in `ui/`, including `ui/style.css`. Commit the sources, Vite configuration, `package.json` and `package-lock.json`. Generated projects ignore `web/` and `node_modules/`. Rebuild after cloning and before packaging. The desktop app loads local assets and needs no Node runtime.

During development, run `npm run watch` alongside `capillary dev`. See [frontend builds](frontends.md) for routing and content security restrictions. The [Blood guide](blood.md) covers native handlers and commands.

## Install a reviewed package

From a project root, browse the bundled [index](../registry/index.json) offline. Review the [manifest](../registry/paging/1.0.0/package.blood) and [source](../registry/paging/1.0.0/paging.blood) before trusting the example.

```sh
capillary registry list
capillary registry list --json
capillary registry install paging@1.0.0 --trust
capillary registry verify paging@1.0.0
capillary plugins
```

Installation checks the SHA-256 of every listed file and registers `lib/paging` in `capillary.json` under the project lock. Existing destinations are refused. The registry runs no scripts or compiler, edits no Blood files in `src/` and grants no window permissions. A package becomes part of your app when compiled. Hashes establish agreement with the chosen index. Trust in the publisher and code still requires review.

Add the dependency in `src/package.blood`, preserving other dependencies.

```blood
Package {
    name: "app"
    version: "0.1.0"
    deps: [Dep { name: "capillary" }, Dep { name: "paging" }]
}
```

Try this in `src/main.blood` and run `capillary test`.

```blood
test "count a partial page" {
    assert paging.pages(30, 20) == 2
}
```

Commit the installed package and project manifests. Run `registry verify` against the reviewed index in CI to catch changed, extra or missing files. Normal builds use the local files without a registry lookup. To remove the package, remove its uses and dependency and run `capillary remove lib/paging`. This leaves the files in place. Review or back them up before moving them out of the way for a new version. See [local package management](plugins.md) for packages with a more complex layout.

## Use a private index

All three registry commands accept `--index`. A local file can optionally be pinned with `--sha256`. An HTTPS index requires a lowercase SHA-256 digest obtained through a trusted channel. Use a URL ending in `/index.json` without credentials, query or fragment. Downloads use the same base directory and reject redirects. The SDK has no default remote registry.

```sh
capillary registry list --index ../reviewed/index.json
capillary registry install paging@1.0.0 --trust --index ../reviewed/index.json
capillary registry verify paging@1.0.0 --index ../reviewed/index.json
capillary registry list --index https://packages.example.org/blood/index.json --sha256 "$REVIEWED_SHA256"
```

The format 1 [example index](../registry/index.json) is a JSON object with a `format` number and a `packages` array. Each entry includes a unique name and version pair, a printable description up to 240 characters and a `files` object mapping filenames to lowercase SHA-256 digests of the exact file bytes. Keep line endings stable across copies. Read a file digest with `shasum -a 256 FILE` or PowerShell `(Get-FileHash FILE -Algorithm SHA256).Hash.ToLowerInvariant()`.

- Store files beneath `NAME/VERSION/` beside the index. Use short lowercase ASCII identifiers starting with a letter and containing letters, digits and underscores. The version consists of three decimal numbers without leading zeroes.
- Include one `package.blood` containing only `Package { name: "NAME", version: "VERSION" }` and 1–63 UTF-8 Blood source files. Use flat filenames such as `paging.blood`. Links, nested paths, device names, `workspace.blood` and installation hooks are excluded.
- Keep each file, including the index, within 1 MiB and each package within 4 MiB. Pin and distribute a new index digest for every change.

## SDK verification

The offline tests cover prompts, lockfiles, registration, integrity checks, rollback and HTTPS policy. Set `CAPILLARY_TEST_VITE=1` on a desktop with the SDK build tools, npm and dependency access to exercise both the local preview and production webview for every framework. The test compares two consecutive builds byte for byte in a temporary project.

```sh
python3 tests/registry_test.py
python3 tests/scaffolds_test.py
CAPILLARY_TEST_VITE=1 python3 tests/scaffolds_test.py
```

## Retry intervals

The bundled [backoff package](../registry/backoff/1.0.0/backoff.blood) computes capped delays for background tasks. Review the source, run `capillary registry install backoff@1.0.0 --trust` and add `Dep { name: "backoff" }` to the app package. Use `backoff.delay(250, 5000, attempt)` to obtain milliseconds beginning at attempt zero. Limit attempts and schedule work outside the UI handler. The package does no I/O.
