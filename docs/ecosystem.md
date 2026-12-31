# Project templates and the Blood package registry

## Start a project

Run `capillary new` in a terminal or use `capillary new --interactive` explicitly. Choose a directory, template, frontend where available, display name and reverse DNS app ID. The CLI shows the template’s existing capabilities and main window permissions before asking which ones to add. Enter accepts each default. Use names or numbers and separate multiple selections with commas. A flag skips its corresponding prompt.

```sh
capillary new Journal --interactive --id dev.example.journal
capillary new Score --framework react --template tally
capillary new Counter --framework vue
```

For automation, provide a directory and omit `--interactive`. The default is a plain HTML counter without optional grants. With redirected input, omitting the directory requires `--interactive`. The CLI refuses existing destinations and leaves no partial app on cancellation. Choose a stable app ID that you control before distributing an app.

## Build a frontend

Use `--template counter` or `--template tally` with `--framework react`, `vue`, `svelte`, `solid`, `vanilla` (Vite) or `html` (no build). Other templates keep their own UI. The older shortcuts still work. For example, `--template svelte` means `--framework svelte --template tally`.

```sh
capillary new Goals --template tally --framework svelte
cd Goals
capillary smoke
npm ci --ignore-scripts
npm run build
capillary smoke --minimum --appearance dark
capillary dev
```

Project creation runs no npm commands. The first smoke test exercises the offline JavaScript preview. The second tests the compiled Svelte component. **Vite replaces the entire `web/` directory.** Edit `ui/` and run `npm run watch` alongside `capillary dev`. See [frontend builds](frontends.md) for component paths and the webview’s content security policy.

## Choose capabilities and permissions

A capability enables a built-in plugin in `capillary.json`. A permission grants scripts in the main window access through `src/main.blood`. Choose each explicitly. Enabling SQLite alone leaves the window unable to run SQL. The following app can run SQL and write to the clipboard. Other windows retain their original grants.

```sh
capillary new Desk --framework solid --capability sqlite --permissions SQLite,ClipboardWrite
capillary plugins Desk
capillary inspect Desk
```

Repeat `--capability` and `--permission` or use comma-separated lists. The plural forms also work. An empty interactive answer or `none` keeps the original template settings, including SQLite for [Notes](plugins.md#try-the-notes-app). Service permissions require their matching capability. The wizard offers only applicable grants. The native-only starter has no webview settings.

| Capability | Main window permission | Extra input |
| --- | --- | --- |
| `sqlite`, `secure`, `fs` | `SQLite`, `Secure`, `FileSystem` respectively | None |
| `http` | `HTTP` | Repeat `--host api.example.com` for each exact hostname |
| `process` | `Process` | Repeat `--executable worker` for each bundled helper |
| `notifications` | `Notifications` | None |
| `single-instance` | App-wide | None |
| `tray` | App-wide | Repeat `--menu reset` for declared menu IDs. A single action is selected automatically in scripts |

The core grants `Window`, `ClipboardRead`, `ClipboardWrite`, `OpenText`, `ImportFile`, `SaveText`, `Message` and `Storage` need no plugin. Run `capillary new --help` for the options. Review [plugin limits](plugins.md), [native services on macOS](services-mac.md) and [Windows services](services-windows.md) before choosing a target. Process allowlists still require you to bundle the trusted executables.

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

The registry commands `list`, `install`, `verify`, `new` and `check` accept `--index`. A local file can optionally be pinned with `--sha256`. An HTTPS index requires a lowercase SHA-256 digest obtained through a trusted channel. Use a URL ending in `/index.json` without credentials, query or fragment. Downloads use the same base directory and reject redirects. The SDK has no default remote registry.

```sh
capillary registry list --index ../reviewed/index.json
capillary registry install paging@1.0.0 --trust --index ../reviewed/index.json
capillary registry verify paging@1.0.0 --index ../reviewed/index.json
capillary registry list --index https://packages.example.org/blood/index.json --sha256 "$REVIEWED_SHA256"
```

For a package-only index, use a JSON object with `"format": 1` and a `packages` array. The [bundled index](../registry/index.json) uses format 2 and also includes [plugins and community templates](registry.md). Each package entry includes a unique name and version pair, a printable description up to 240 characters and a `files` object mapping filenames to lowercase SHA-256 digests of the exact file bytes. Keep line endings stable across copies. Read a file digest with `shasum -a 256 FILE` or PowerShell `(Get-FileHash FILE -Algorithm SHA256).Hash.ToLowerInvariant()`.

- Store files beneath `NAME/VERSION/` beside the index. Use short lowercase ASCII identifiers starting with a letter and containing letters, digits and underscores. The version consists of three decimal numbers without leading zeroes.
- Include one `package.blood` containing only `Package { name: "NAME", version: "VERSION" }` and 1–63 UTF-8 Blood source files. Use flat filenames such as `paging.blood`. Links, nested paths, device names, `workspace.blood` and installation hooks are excluded.
- Keep each file, including the index, within 1 MiB and each package within 4 MiB. Pin and distribute a new index digest for every change.

## SDK verification

The offline tests cover prompts, lockfiles, registration, integrity checks, rollback and HTTPS policy. Set `CAPILLARY_TEST_VITE=1` on a desktop with the SDK build tools, npm and dependency access to exercise both the local preview and production webview for Counter and Tally with every Vite frontend. The test compares two consecutive builds byte for byte in a temporary project. On macOS and Windows it also checks that a generated SQLite grant works and that a service without a grant stays inaccessible.

```sh
python3 tests/registry_test.py
python3 tests/scaffolds_test.py
CAPILLARY_TEST_VITE=1 python3 tests/scaffolds_test.py
```

## Retry intervals

The bundled [backoff package](../registry/backoff/1.0.0/backoff.blood) computes capped delays for background tasks. Review the source, run `capillary registry install backoff@1.0.0 --trust` and add `Dep { name: "backoff" }` to the app package. Use `backoff.delay(250, 5000, attempt)` to obtain milliseconds beginning at attempt zero. Limit attempts and schedule work outside the UI handler. The package does no I/O.
