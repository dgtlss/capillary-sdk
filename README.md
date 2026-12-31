# Capillary 1.5.0

[Website](https://usecapillary.com/) · [Documentation](https://usecapillary.com/docs) · [Download SDK](https://github.com/dgtlss/capillary-sdk/releases/latest) · [MIT licence](LICENSE)

Build desktop apps for macOS, Windows and Linux with a **Blood core**. Use [native controls](docs/plain.md), your web frontend in a system webview, or [both in one window](docs/hybrid.md). Your users don’t need Node, Python, a local server or a bundled browser.

## Start a project

See the [one-command installers](docs/installation.md) for macOS, Windows and Linux, or [try the playground](https://usecapillary.com/playground). With the SDK on PATH, run `capillary new --interactive` to choose a renderer, template and permissions. Bring React, Vue, Svelte or Solid, or start with a [native Blood app](examples/native/README.md).

With the [platform build tools](docs/cli.md#requirements) installed, start a desktop app in a writable folder.

```sh
capillary create my-app
cd my-app
capillary dev
```

The development command can fetch a checksum-pinned Blood compiler. Use `--no-install` for a prepared offline setup. [Try the UI components](https://usecapillary.com/ui), [run a background index](docs/tasks.md) or [plan a deployment](docs/deploy.md).

### From a source checkout

Install [Blood 0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26), Python 3.9+ and your [platform build tools](docs/cli.md#requirements). With Git on macOS or Linux, run the following commands in a writable directory. See the [Windows setup](docs/windows.md) or [download the portable SDK](docs/sdk.md) if you prefer a ZIP.

```sh
git clone --depth 1 https://github.com/dgtlss/capillary-sdk.git
cd capillary-sdk
./capillary doctor
./capillary new ../MyApp
./capillary dev ../MyApp
```

Edit the interface in `../MyApp/web/` and the application logic in `../MyApp/src/main.blood`. Run `./capillary package ../MyApp` to create a distributable build.

## Review a release

Run `capillary warden audit --profile production` in your app directory, then open [Security Centre](docs/security-centre.md) in Studio. Track manual reviews with [OWASP Advisor](docs/advisor.md), export a CycloneDX inventory and choose from [11 new security plugins](docs/security.md). Existing apps keep their permissions.

## Build a desktop interface

[Capillary UI](docs/ui.md) includes 94 controls, editable sources and a theme editor. Install just what the app uses. The command leaves your entry point and permissions unchanged.

```sh
capillary ui list
capillary ui add basics dialog date-picker icon/search
```

Follow the [print queue example](docs/ui.md#basic-controls) or try the [component reference](docs/ui-components.md).

## Use a plugin

Find [official and community plugins](https://usecapillary.com/plugins), review their permissions and lock verified source into a project. From the app directory, try the following commands.

```sh
capillary search csv
capillary add @capillary/csv
capillary audit
```

Add `--registry live` to search, add and audit against the [signed public registry](docs/plugin-registry.md). Run `capillary plugin new my-plugin` to create a standalone project. Learn how to [manage dependencies](docs/plugin-manager.md), [build a plugin](docs/plugin-authoring.md) and [submit it for review](docs/plugin-registry.md).

## See it in action

On macOS, try [Contour](examples/editor/README.md) for editing and searching code or [Quarry](examples/database/README.md) for exploring SQLite snapshots. Quarry uses the Python runtime in Xcode Command Line Tools. Browse [plugins](https://usecapillary.com/plugins) and [templates](docs/registry.md), [share your app](CONTRIBUTING.md#community-programmes) or [join the discussion](https://github.com/dgtlss/capillary-sdk/discussions).

![Ink, a two-window palette editor built with Capillary](docs/images/ink.png)

[Ink](examples/ink) uses Blood for palette generation, undo history, CSS import and export and WCAG contrast calculations. Its second native window updates as you change a colour. Run `./capillary run examples/ink` to try it.

Start with the [SDK installation guide](docs/sdk.md), [public release notes](docs/releases.md) or [Electron and Tauri migration assistant](docs/migrate.md). Run `./capillary docs build` and open `build/site/index.html` for the complete searchable offline reference in one file.

## Explore ten million rows

Run `./capillary run examples/torrent` and select **Orders · 10M**. Jump to row 10000000, search the order book or import a local CSV or SQLite snapshot. [Torrent](examples/torrent/README.md) combines the [virtual grid](docs/grid.md) with incremental indexing in Blood.

## Compare the same workload

Compare [the same million-row app](https://usecapillary.com/#benchmarks) built with Capillary, Electron and Tauri. Download the matching source projects and inspect the [measurement method](docs/performance-comparison.md) for size, startup, memory, queries, IPC, CPU time and energy estimates.

## Try a large dataset

```sh
./capillary run examples/ledger
```

Choose **Explore large books** and **Sample · 10 million**. Blood generates the transactions and returns 100 rows per page. On an Apple M5 the median time to filter completed income was 25 ms across three runs, including the DOM update. See the [measurements](docs/performance.md) and [Electron and Tauri benchmark](docs/ledger-benchmark.md).

For a smaller example, [Dispatch](examples/dataset/README.md) shows how to query a million parcels with the [dataset API](docs/dataset.md). For files larger than RAM, try `./capillary run examples/trace --log /path/to/app.log`. To build a desktop utility with no webview, use `./capillary new ../Measure --template plain`.

## Try shared state

```sh
./capillary new ../Board --template pulse
./capillary dev ../Board --live
```

Type in the native topic field. The display window updates from the same [Blood state](docs/state.md). Try the [debugger](docs/developer-tools.md) on the draft field or change a Blood handler with [live reload](docs/live-blood.md). Windows uses a process restart for Blood edits.

Open [Capillary Studio](docs/studio.md) with `./capillary studio examples/ink` to build a screen visually, preview it, inspect project permissions or debug an app. Explore [background events](docs/desktop-background.md) and the optional [network worker](docs/network.md).

## Try a hybrid app

Run `./capillary run examples/ledger`. Use native search to filter transactions, change Appearance in Settings, and open the command palette with ⌘K or Ctrl+K. The [Ledger example](examples/ledger/README.md) uses [Capillary UI](docs/ui.md) for its resizable panes, virtualized grid, tree, forms and dialogs.

- Start with `./capillary new --interactive` or choose a [Vite template](docs/ecosystem.md). [Hot CSS and accepted module edits](docs/hot.md) preserve the current page.
- Add an optional [database helper](docs/database.md), or install reviewed [Blood packages](docs/ecosystem.md).
- Build [offline installers](docs/installers.md) and choose between existing release hosting and the optional self-hosted [Capillary Cloud](docs/server.md).

## Try the counter

Install Python 3.9+ and [Blood 0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26). On macOS and Linux the CLI also searches `~/.blood/bin`.

| Host | Prerequisites |
| --- | --- |
| macOS 15+ on Apple Silicon | Xcode Command Line Tools. Uses AppKit and WKWebView |
| Linux with GTK 3 | Clang 16+, pkg-config, WebKitGTK 4.1 (2.40+), JSON-GLib. See the [Ubuntu setup](docs/cli.md#requirements) |
| Windows x64 | Visual Studio 2022 C++ tools, Windows SDK, LLVM 16+ and WebView2 Evergreen. Follow the [Windows setup](docs/windows.md) |

These prerequisites cover web and hybrid apps. For a widget-only project follow the [native setup](docs/plain.md) and run `capillary doctor --native`. Build on the target operating system. On Windows, use an x64 Native Tools Command Prompt and run `.\capillary.cmd doctor` and `.\capillary.cmd run templates\basic` from the checkout. On macOS or Linux, use the commands below.

```sh
git clone https://github.com/dgtlss/capillary-sdk.git
cd capillary-sdk
./capillary doctor
./capillary run templates/basic
```

Click + or − to update state in Blood. Reset from the window or the menu. The [Blood handler](templates/basic/src/main.blood) emits a change event to the [web UI](templates/basic/web/main.js).

## Choose a template

```sh
./capillary new ../MyApp --id dev.example.myapp
./capillary dev ../MyApp
```

Choose a template based on the example you want to learn from.

| Template | What it demonstrates |
| --- | --- |
| [Plain](examples/plain) | A native unit converter using AppKit, GTK or Win32 |
| [Buffers](examples/buffers) | Read a mapped file and a dynamic binary result from Blood |
| [Compute](examples/compute) | Run and cancel parallel prime counts |
| [Dataset](examples/dataset) | Filter, aggregate and page a million parcels |
| [Search](examples/search) | Rank and highlight matching documents |
| [Torrent](examples/torrent) | Explore CSV and SQLite files with a virtual grid |
| [Scene](examples/scene) | Explore a graph with 10,000 nodes and 50,000 links |
| [Trace](examples/trace) | Seek, search and follow a log file |
| [Counter](templates/basic) (default) | A few Blood commands, event subscriptions and a native menu |
| [Notes](templates/notes) | A searchable SQLite notebook on macOS and Windows. Start with [plugins](docs/plugins.md) |
| [Pace](examples/pace) | A speech timer with a reusable Blood library. Follow the [hands-on tutorial](examples/pace/README.md) to add a speaking speed |
| [Pulse](examples/pulse) | Shared Blood state, native bindings, routes and a read-only display |
| [Ledger](examples/ledger) | A cashbook with native controls and a keyboard-accessible transaction grid |
| [Vanilla, React, Vue, Svelte](docs/ecosystem.md) | Vite frontends with a local preview and a shared Blood example |
| [Ink](examples/ink) | A palette editor with two windows, undo history, a persistent library, clipboard access and file dialogs |

For example, `./capillary new ../MyStudio --template ink --id dev.example.studio` includes the artwork, tests and contrast window.

Edit `../MyApp/src/main.blood` to add commands, windows and menu items. Edit `../MyApp/web/` to change the interface. Web edits reload in place and preserve Blood state. Blood edits rebuild the app. Close the window to leave development mode.

```sh
./capillary inspect ../MyApp
./capillary test ../MyApp
./capillary smoke ../MyApp --snapshot build/myapp.png
./capillary package ../MyApp
```

Look in `../MyApp/.capillary/release/` for a Mac app and ZIP, a Linux application directory and tarball, or a Windows folder and portable ZIP. Extract the whole Windows folder and keep the executable, Blood DLL and resources together. The [Windows runtime requirements](docs/windows.md#run-a-packaged-example) are WebView2 Evergreen and the x64 Visual C++ v14 Redistributable. Local builds use ad hoc signatures on macOS and unsigned Windows binaries. For distribution, [sign your app](docs/signing.md) with `capillary package --sign IDENTITY`. Add `--notarize PROFILE` to submit a Developer ID app to Apple and staple the ticket.

On Windows, [configure a signing certificate](docs/signing.md#automate-windows-releases) once and run `.\capillary.cmd release ..\MyApp` from the x64 developer shell. Capillary signs and timestamps the Windows binaries, checks the extracted ZIP and saves the ZIP and a JSON receipt under `..\MyApp\.capillary\distribution\`.

For a complete macOS release, [configure Developer ID and a Keychain profile](docs/signing.md#release-a-zip-and-dmg-together) once. Then run `./capillary release ../MyApp`. Capillary submits the signed app and disk image to Apple, staples both tickets, checks Gatekeeper and saves the verified ZIP, DMG and SHA-256 receipt in `../MyApp/.capillary/distribution/`.

To package an existing bundle on macOS, [create a drag-to-Applications disk image](docs/signing.md#make-a-macos-disk-image) from the finished bundle with `./capillary dmg ../MyApp/.capillary/release/MyApp.app`. This command uses the optional Python package `dmgbuild`.

## Automatic updates

[Choose a static HTTPS directory](docs/updates.md) once and keep using the signed release command. For example, from a configured signing Mac, replace the example URL with your own.

```sh
./capillary updates https://downloads.example.org/myapp/stable ../MyApp
./capillary release ../MyApp
```

Publish the versioned download first and the generated feed last. Mac apps get background updates and a native **Check for Updates…** menu item. Windows users install through the generated App Installer file. The portable Windows ZIP stays independent. Updates are opt-in and require no changes to your renderer or Blood handlers.

Use [channels and staged publishing](docs/publishing.md) to upload through S3, R2, GitHub Releases, your own HTTPS endpoint or a local directory. The [release coordinator](docs/multibuild.md) combines local signing and protected GitHub Actions runners. Preview the plan offline with `./capillary release examples/ink --platform all --dry-run`.

## How it fits together

- [Desktop integrations on Mac](docs/desktop-mac.md) and [Windows](docs/desktop-windows.md) cover file associations, deep links, tray menus and shortcuts.
- [Native services on Mac](docs/services-mac.md) and [Windows](docs/services-windows.md) cover app-scoped files, secure storage, HTTPS and helpers.
- [Developer tools](docs/developer-tools.md) include generated TypeScript contracts, a VS Code extension and the development inspector.
- [Diagnostics](docs/diagnostics.md) covers performance budgets and privacy controls for crash summaries.

- [Project and CLI guide](docs/cli.md) covers prerequisites, the manifest, building, packaging and smoke scripts.
- [Windows guide](docs/windows.md) walks through building, testing and packaging an Ink-based app with WebView2.
- [Moving an Electron app to Capillary](docs/electron.md) maps common Electron APIs and walks through porting an IPC command to Blood.
- [Blood API](docs/blood.md) covers application state, typed commands, window declarations, events and menu actions.
- [Using Vite and other front ends](docs/frontends.md) shows how to package a module-based UI.
- [Renderer API](docs/renderer.md) covers the JavaScript bridge, TypeScript definitions, permissions, dialogs and storage.
- [Architecture and trust boundaries](docs/architecture.md) explains the generated C interface, worker queue and local asset policy.

The compiler pins Blood 0.0.26. Its language and ABI are pre-alpha. Regenerate the library and header together when changing compiler versions.

## Work on the framework

Run `python3 tools/verify.py` for a full local check. On Windows use `py -3 -X utf8 tools\verify.py` in the x64 developer prompt. It builds fresh Counter, Pace and Ink apps, adds Notes on macOS and Windows, runs Ledger, checks documentation links and Blood snippets, and runs the Pace and Electron exercises straight from their Markdown. It also tests live reload, cancels native file panels and validates unpacked release archives. It opens test windows briefly. For headless Linux, use `dbus-run-session -- xvfb-run -a python3 tools/verify.py`.

For a narrower check, run individual commands.

```sh
./tools/check-core.sh
python3 tests/cli_test.py
node --test tests/renderer.test.mjs
./capillary test examples/ink
./capillary smoke examples/ink
./capillary smoke templates/basic
./capillary smoke templates/basic --script tests/trust.js
```

The core checks include Blood tests, a threaded C integration test, 100,000 native calls and filesystem containment tests. The verification script also runs standalone renderer and TypeScript checks when `node` and `tsc` are on PATH. Both are optional. Smoke tests run inside a real system webview.

## Community and licensing

Read the [contribution guide](CONTRIBUTING.md) and [security policy](SECURITY.md). Capillary is available under the [MIT licence](LICENSE), including for commercial use. See the [third-party notices](THIRD_PARTY_NOTICES.md) for dependency terms.
