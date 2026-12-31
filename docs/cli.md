# Projects and the CLI

With the [SDK installed](installation.md) and your platform’s native tools ready, open a terminal in the parent folder for your new app.

```sh
capillary create my-app
cd my-app
capillary dev
```

Click **+** a few times, then change the button colour in `web/style.css`. The window keeps its count. On macOS and Linux, try [editing the handler](live-blood.md) while the app runs. Quit the app or press Control+C to end the session.

`create` works offline. Choose `--interactive` for the full set of options or add `--framework react` for a [managed Vite frontend](frontends.md). The default HTML starter needs no Node runtime. Only start development in trusted projects. Vite configuration, plugins and app code run with your user privileges.

Run [local security checks](security.md) with `capillary warden audit`, record evidence with `capillary owasp review` and export a source inventory with `capillary sbom`. Only use `--inspect` on trusted code.

[Browse plugins](https://usecapillary.com/plugins), [install a scoped package](plugin-manager.md), [create a plugin](plugin-authoring.md) or [submit one for review](plugin-registry.md). Studio shows package details and requested permissions before you install from the CLI. The earlier built-in and registry commands remain available.

Use `./capillary` from the SDK checkout or `.\capillary.cmd` on Windows. Alternatively put that directory on your PATH and run `capillary` from an application directory. Commands accept a project path and default to the current directory. Only build projects whose source you trust. Packaging compiles and executes the app’s configuration and startup code.

If `~/.local/bin` is already on your PATH, you can link the launcher there from the SDK checkout. Keep the checkout in place. The launcher follows its link to find the SDK.

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/capillary" "$HOME/.local/bin/capillary"
capillary doctor
```

## Requirements

Install Python 3.9+ and the native dependencies below. On first use, `dev` installs missing Blood 0.0.26 from the upstream GitHub release on Apple Silicon, Linux x86-64 and arm64, and Windows x64. It verifies the archive against the SDK’s pinned SHA-256 before extracting it. Existing compilers must report the expected version. Use `capillary dev --no-install` to require preinstalled Blood and frontend dependencies. Windows host builds can still fetch the [pinned native dependencies](windows.md).

The managed tools live under `~/.cache/capillary/toolchains` on macOS and Linux or `%LOCALAPPDATA%\Capillary\Cache\toolchains` on Windows. Set `CAPILLARY_CACHE` to change the cache root. Other SDK commands can reuse the managed Blood installation. No system packages or shell profiles are modified.

macOS builds need Apple Silicon, macOS 15+ and Xcode Command Line Tools. The CLI checks PATH and `~/.blood/bin/blood`. Set `BLOOD` to an absolute executable path to override discovery. A packaged Mac app only needs macOS.

On Windows x64 use the [Windows setup guide](windows.md). The native build needs Visual Studio 2022 C++ tools, a Windows SDK and LLVM. Packaged applications use WebView2 Evergreen and the Visual C++ v14 x64 Redistributable.

On Ubuntu 24.04 install the system development packages.

```sh
sudo apt install clang libc6-dev pkg-config libwebkit2gtk-4.1-dev libjson-glib-dev python3
```

Use a desktop session for `run`, `smoke` and `dev`. For a headless smoke test, install `xvfb`, `xauth`, `dbus-x11` and a system font. Run `dbus-run-session -- xvfb-run -a ./capillary smoke templates/basic` from the SDK. Keep the executable and its sibling `resources` directory together when unpacking the Linux tarball. Users need a compatible Linux system with WebKitGTK 4.1 (2.40+), GTK 3 and JSON-GLib installed. Build against the oldest distribution you intend to support.

Blood 0.0.26 lists a Haswell or Zen class CPU as the minimum for its Linux x86-64 compiler. For arm64 it lists Graviton2 or Raspberry Pi 5 class CPUs. To target older CPUs you can build with `BLOOD_CPU=generic` on a machine that can run the compiler. Our additional x86-64 tests used QEMU for the compiler and an emulated Linux desktop. Test on the physical hardware you intend to ship to.

## Renderer modules

Use `"modules": ["grid", "application"]` in a web or hybrid manifest to stage optional files in `capillary-modules/` under the packaged web root. Import the [grid and its stylesheet](grid.md) or the [workspace checkpoint helper](roadmap-5.md) using relative URLs. The third module, `cloud`, provides the optional Cloud client. The CLI rejects duplicate modules and collisions with project files. Run `capillary modules` to copy editable modules into your project instead.

## Engines and native forms

Run `capillary doctor --native` to check a [widget-only project](plain.md). On Ubuntu install `clang`, `libc6-dev`, `pkg-config`, `libgtk-3-dev`, `nlohmann-json3-dev`, a C++ standard library and Python. Install both sets of prerequisites to run the full SDK suite.

A native project sets `"renderer": "native"` and uses `Window.controls` and `tests/smoke.json`. It has no web directory. Omit the renderer field for web and hybrid apps. Try `capillary new Measure --template plain`.

For a web project add any combination of `"engines": ["dataset", "search", "scene"]`. Each needs the matching package dependency and window commands. [Binary buffers](buffers.md) and [compute jobs](compute.md) have separate configuration and grants. Use `--template` with `buffers`, `compute`, `dataset`, `search`, `scene` or `trace` for an example. Try `capillary new Explorer --template torrent` for a [CSV and SQLite explorer](../examples/torrent/README.md). Open a fixture with `capillary run Explorer --input /absolute/path/orders.csv`. The [Trace](trace.md) project accepts `--log PATH` on run, dev and smoke.

Use [ServiceKit](servicekit.md) for local macOS file and media operations or the [network scheduler](jobs.md) for persistent work. Both are optional.

## Project layout

```text
MyApp/
  capillary.json
  capillary.d.ts
  src/
    package.blood
    main.blood
  web/
    index.html
    main.js
    style.css
  tests/smoke.js
```

The manifest supplies the bundle identity. Use a unique id before saving real data. Apps with the same id share their data directory.

```json
{
  "name": "MyApp",
  "id": "dev.example.myapp",
  "version": "0.1.0",
  "profile": "balanced",
  "frontend": "web"
}
```

The first three fields are required. `frontend` defaults to `web`. Set it to `dist` or another relative directory to package an existing front end. Build it before running Capillary. See the [Vite walkthrough](frontends.md). Use local scripts, styles, fonts and images. The host serves the directory at `capillary://app/` on macOS and Linux or `https://capillary.invalid/` on Windows with a restrictive Content Security Policy. Use relative asset paths and hash routing. File and directory names cannot contain URL delimiters, control characters or backslashes. Each path component is limited to 255 UTF-8 bytes, with a 1,024-byte limit on the relative path. Hidden entries are skipped. Symbolic links and web files over 32 MiB are rejected. Keep secrets and private source files out of this directory. To use an app icon on all three platforms, add `"icon": "assets/MyApp.png"` to the manifest with a 1,024 × 1,024 PNG. Capillary generates the Mac ICNS with native tools, embeds a multi-size icon in the Windows executable and supplies the PNG to GTK. A prebuilt `.icns` path is accepted for macOS only. See [Ink’s icon source](../examples/ink/artifacts/app-icon/v1).

The CLI stages the framework and the project’s `src` package in `.capillary/workspace` for the Blood compiler. The project package is named `app`. Use `capillary test` inside an app for tests against the current SDK. The generated workspace and outputs are disposable. Commit source files and ignore `.capillary/`.

### Release optimization profiles

Set the optional top-level `profile` in `capillary.json` to choose how Capillary compiles the Blood library and native host. Omitting it selects `balanced`. The Counter template used by `capillary new MyApp` explicitly selects `compact` to keep the starter app small.

The profile applies to web, hybrid and native apps on `build`, `run`, `package`, `release` and `installer`, including both architectures of a universal Mac app. Build frontend assets separately as usual.

| Profile | When to use it | Blood `--opt` | Clang on macOS and Linux | MSVC on Windows |
| --- | --- | --- | --- | --- |
| `compact` | Prioritize a small download | `z` | `-Oz` | `/O1` |
| `balanced` | Start here for general use | `s` | `-Os` | `/O1` |
| `performance` | Try more aggressive optimization for CPU-intensive work | `3` | `-O3` | `/O2` |

For single-architecture arm64 web and hybrid apps on macOS, `compact` also links with `-Wl,-objc_stubs_small` to reduce the space used by Objective-C message stubs.

Override the manifest for one build or archive with `--profile`. For example, from your project directory run either command below.

```sh
capillary build --profile performance
capillary package --profile compact
```

The override works with signing options and leaves the manifest unchanged. All profiles use the same output paths. Copy any artifacts you want to compare before rebuilding. For a signed `release` or an installer, set the profile in the manifest. Commit that change before starting a [remote release](multibuild.md).

`dev` and `dev --live` keep Blood level `1`. Smoke tests use level `s`. Both modes use `-O2` on macOS and Linux and `/O1` on Windows. The separate [`capillary profile` command](diagnostics.md) measures installed size from a release build and startup and memory from a smoke build.

### Local Blood packages

Separate reusable application logic from the desktop handler. Add `"packages": ["lib/reading"]` to `capillary.json` and put the package’s own manifest and sources inside that folder. Each path must be unique, relative to the project and free of symbolic links.

For example, `lib/reading/package.blood` can declare a library with no host capabilities.

```blood
Package { name: "reading", caps: [] }
```

Reference the library by package name in `src/package.blood`. Capillary supplies the workspace membership. The staged directory names are private to the CLI, so use a name-only dependency for these packages.

```blood
Package {
    name: "app"
    deps: [Dep { name: "capillary" }, Dep { name: "reading" }]
}
```

Use `namespace reading` in the library and call its public functions from `app`. The library’s tests run with `capillary test`, and edits trigger a rebuild in `capillary dev`. Only the compiled code goes into the application. Keep library directories outside the configured web root.

## Commands

| Command | Result |
| --- | --- |
| `capillary doctor` | Show host tools and requirements |
| `capillary create my-app` | Scaffold an offline project with managed [development settings](#development-loop) |
| `capillary new --interactive` | [Choose a project, template, name and app ID](ecosystem.md). Try `--template ledger` for a hybrid app |
| `capillary ui` | Install [Capillary UI](ui.md) in a new frontend subdirectory |
| `capillary ui list` | Browse components by group, with optional `--json` output |
| `capillary ui add forms overlays icon/search` | Install [collections and individual icons](ui.md#collections-and-icons). Add `--unstyled` to omit stylesheets |
| `capillary ui add theme` | Add the [runtime theme helper](ui.md#theme-editor-and-runtime-themes) |
| `capillary ui add basics` | Install the twelve [basic controls](ui.md#basic-controls), including fields, buttons, tables and lists |
| `capillary ui add data-grid command-palette` | Add [desktop components](ui.md#add-individual-components) and the matching framework adapter |
| `capillary search --registry live` | Fetch the [signed registry](plugin-registry.md#live-registry). Omit the flag for offline search |
| `capillary add @capillary/csv --registry live` | [Review and install](plugin-manager.md) a plugin with its dependencies. Use `--dry-run` to preview the plan |
| `capillary audit --strict --registry live` | Check installed sources, publishers, retirements and advisories |
| `capillary registry list` | Browse and [pin a reviewed Blood package](ecosystem.md) |
| `capillary db init --driver sqlite` | Configure [named statements and migrations](database.md) |
| `capillary installer --format universal --verify-intel` | Build a dual-architecture DMG and check both slices. Other [formats](installers.md) include `nsis`, `deb` and `appimage` |
| `capillary server --help` | Configure an optional [loopback update origin and dashboard](server.md) |
| `capillary new ../Notes --id dev.example.notes` | Scaffold the counter in a new directory. Use `--template pace` for a local Blood library or `--template ink` for a two-window example. Add `--name "My Notes"` to choose a different display name |
| `capillary studio [project]` | Launch [Studio](studio.md) with the project selected |
| `capillary add sqlite`, `capillary remove sqlite`, `capillary plugins` | [Manage built-ins and local Blood packages](plugins.md). Start a SQLite project with `capillary new Journal --template notes` |
| `capillary types` | [Generate TypeScript declarations](developer-tools.md). Add `--check` to detect stale output |
| `capillary version patch` | Increment the project version atomically. Use `minor` or `major` to reset lower components. Leaves Git untouched |
| `capillary sdk bump patch` | For SDK maintainers only. Increment the [framework version](releases.md#version-policy) across all SDK packages. Also accepts `minor` or `major` |
| `capillary notes --from v1.0.0` | Print Markdown from subsequent non-merge commits affecting this app. Omit `--from` for the complete history |
| `capillary deploy` | Preview a [three-platform deployment](deploy.md) offline. Use `--install-workflow` to set up the project |
| `capillary release-workflow` | [Create a GitHub Actions workflow](multibuild.md) for trusted signing runners |
| `capillary release --platform all --publish` | Collect verified releases from native machines and [publish](publishing.md). Add `--dry-run` to preview |
| `capillary publish --receipt PATH` | Upload from existing receipts. Use `--stage` to hold feeds and `history`, `promote` or `rollback` to manage them |
| `capillary profile`, `capillary crashes` | [Measure launches, enforce budgets or read local crash summaries](diagnostics.md) |
| `capillary dev` | Reload local web edits, rebuild native changes and enable Web Inspector |
| `capillary inspect` | List windows, initial visibility, commands, permissions and menu items. Use `--json` for the full Blood configuration |
| `capillary check` | Type-check and lint the app and framework, then validate the window and menu declarations |
| `capillary test` | Also run Blood tests |
| `capillary run` | Build a release app and launch its executable once |
| `capillary build` | Produce the app under `.capillary/release/` |
| `capillary package` | Build and create an archive beside the app |
| `capillary package --sign IDENTITY` | Sign and verify the app and its extracted ZIP. Use `build --sign IDENTITY` for just the app |
| `capillary updates URL [project]` | Set the [automatic update directory](updates.md) in `capillary.json`. On Mac also create or reuse the Sparkle signing key |
| `capillary release` | [Sign and timestamp Windows binaries](signing.md#automate-windows-releases) or [submit the signed Mac app and DMG to Apple for notarization](signing.md#release-a-zip-and-dmg-together) |
| `capillary dmg MyApp.app -o MyApp.dmg` | Create and verify a [Mac disk image](signing.md#make-a-macos-disk-image) from an existing app. Add `--sign IDENTITY` to sign the image and `--notarize PROFILE` to submit it to Apple if the app already has a stapled ticket |
| `capillary verify-signature PATH` | Verify a certificate-signed Mac app or all top-level Windows EXEs and DLLs in an extracted app directory |
| `capillary smoke` | Run an isolated test build with the system webview |

The CLI holds an exclusive project lock while compiling and packaging. It creates each archive privately and publishes it only after validation. A failed build or archive step preserves the previous release. Linked output folders and archive files are refused.

Windows ZIPs contain a portable folder with an executable, Blood DLL, web resources and license notices. See the [distribution notes](windows.md#make-and-package-an-app).

On Windows and macOS, `release [project]` places versioned downloads and a JSON receipt in `.capillary/distribution/`. Use `--output-dir PATH` to change the destination. Repeat `--helper FILE` or `--resource FILE` to include additional files. These CLI file paths resolve from the current working directory. Windows accepts `--sign THUMBPRINT`, `--machine-store`, `--user-store` and `--timestamp-url URL`. macOS accepts `--sign IDENTITY`, `--keychain PATH`, `--notarize PROFILE` and `--background FILE` for Finder artwork.

Mac ZIPs contain only the signed app files. Capillary omits extended attributes so unzip tools do not create extra `._` files inside the bundle. To verify an extracted app, run `codesign --verify --strict MyApp.app`. The default ad hoc signature is for local testing. For distribution use `capillary package --sign IDENTITY --notarize PROFILE`. The [signing guide](signing.md) covers Developer ID, Apple submission, Windows Authenticode, timestamping and verification.

## Inspect permissions before running

The [Blood inspector](../tools/inspect/main.blood) calls the app’s `configure()` function and applies the same validation as the native host. It does not call `start()`, create windows or require a built front end. Only run it on trusted project code. A grant in this report authorizes the renderer to request that operation. It does not restrict the trusted Blood handler itself.

```sh
./capillary inspect examples/ink
./capillary inspect examples/ink --json > windows.json
```

For example, the inspector window should have no direct native permissions. Check an exported configuration in a test with Python.

```python
import json
from pathlib import Path

windows = json.loads(Path("windows.json").read_text())["windows"]
contrast = next(w for w in windows if w["id"] == "contrast")
assert contrast["permissions"] == []
assert set(contrast["commands"]) == {"contrast.read", "contrast.set"}
```

`check` and `test` also evaluate declarations. Missing packaged entry pages are diagnosed at build time, after the front end has been staged.

## Development loop

`create` writes `capillary.dev.json` with two boolean settings. Commit the file and restart dev after changing it. Existing projects and `capillary new` default to both settings off.

- `live` enables [Blood session transfers](live-blood.md) for Counter, Tally and Pulse on macOS and Linux. Override with `--live` or `--no-live`. Windows uses restarts. Native, compute and task projects require restarts.
- `vite` enables the [managed frontend build](frontends.md) for Vite starters. It replaces the generated `web/` directory. Use `--no-vite` to serve existing files and run your own build.
- Open the [inspector](developer-tools.md#inspect-a-running-app) with Command+Shift+I on macOS or Control+Shift+I elsewhere. Run `capillary dev --profile` to measure release size and one isolated smoke launch before opening your development session. Use [profile](diagnostics.md) for repeated measurements and workloads.

`capillary dev` watches the configured front-end directory, Blood sources, local packages, app manifest, icon and SDK. It skips hidden files and directories, including tool caches and Git metadata. Each window can swap linked stylesheets and [explicitly accepted ES modules](hot.md) while preserving its page. HTML, unhandled assets and unmatched modules trigger a full page reload and reset JavaScript variables. Blood state and window instances survive. Re-subscribe to events on page load and fetch current state with a read command, as in the counter. The manifest and native host sources trigger a full rebuild and relaunch. Blood edits relaunch the app when live mode is disabled.

Development assets are staged outside the signed bundle. A missing entry page, rejected symlink or failed build leaves the last good app running. A [development overlay](hot.md) shows renderer and rebuild errors. The CLI communicates with its own child over a private pipe. It opens no listening socket. Only development builds accept the asset override and reload signal. Release and smoke builds use packaged resources.

In `dev` and `smoke`, the terminal shows console output with the window id. For example, `console.info("Loaded", 5)` in the inspector prints `[contrast] info Loaded 5`. Messages are truncated after 4,000 JavaScript code units and control characters become spaces. Avoid logging private data. Inspect complex objects in Web Inspector.

Uncaught exceptions, unhandled promise rejections and failures to load scripts or stylesheets are reported even during page startup. The development app stays open so a source edit can fix the problem. The smoke process fails if any window reports one of these errors while the test is running. A deliberate `console.error()` just logs a message. Use `throw` to fail an assertion. Release packages omit both the terminal hooks and the diagnostics script.

From the SDK checkout on macOS or Linux with a display, run `python3 tests/create_dev.py` to time project creation through the first completed webview navigation. Supply a trusted, locally built SDK ZIP as the only argument to include the local installer. The timer excludes archive creation, SDK download and display presentation. The test also verifies that the same window retains JavaScript and Blood state across edits.

Run `python3 tests/dev.py` from the SDK checkout to test the watch cycle with a disposable app. This exercises a failed update, a successful web reload that retains Blood state and a native edit that replaces the process.

## Smoke tests

```sh
capillary smoke --appearance light --minimum --snapshot build/narrow.png
capillary smoke --repeat 5 --report build/results.json
```

A smoke script is the body of an async JavaScript function run after the first visible page loads. Await an observable ready state before using your UI. Throw to fail. Return a JSON value to include it in the report. The CLI uses `tests/smoke.js` if present, or checks that the bridge and document exist. Supply `--script path/to/test.js` to override. Use `--window id` to open and test a specific window, including one declared as hidden. See [Ink’s inspector test](../examples/ink/tests/contrast.js). The default timeout is 30 seconds per launch, adjustable with `--timeout`.

```js
const before = await capillary.invoke("read");
const after = await capillary.invoke("change", 1);
if (after !== before + 1) throw new Error("Counter did not update");
return { before, after };
```

The [counter smoke test](../templates/basic/tests/smoke.js) also clicks controls, checks an event and verifies denied permissions. `readyMs` measures from early process initialization to the finished webview navigation. It excludes compilation and does not guarantee the last frame has been painted. A snapshot contains the webview content, excluding the OS title bar. Each smoke launch uses a temporary store and a separate clipboard for bridge calls. Native actions such as opening a file panel can still affect the desktop. Smoke code is compiled out of release builds.

### Driving the native app in a smoke script

The test runner provides `capillaryTest` only within the injected test body. All methods are asynchronous. They exercise real native menu items and webviews.

| Method | Operation |
| --- | --- |
| `menu(itemId)` | Activate the declared menu item by id |
| `shortcut(key, shift = false)` | Send a lowercase letter with Command on Mac or Control on Linux and Windows to the native menu. Pass true for Shift |
| `title(windowId)` | Read the native title |
| `size(windowId)` | Read the webview’s native `{width, height}` in logical units, excluding the menu and title bar |
| `read(windowId, selector)` | Read the matching element’s value or text as a string |
| `click(windowId, selector)` | Call the matching DOM element’s click method |
| `close(windowId)` | Close a different window from the test runner’s window |
| `useTestFile(windowId)` | Use a disposable `document.txt` for the next permitted text dialog in this window, skipping file selection |
| `cancelDialog(windowId)` | Cancel the active native text panel and return true, or return false if none is open |
| `answer(windowId, accept)` | Press the indicated button on a message or confirmation panel. Returns false if the panel or button is unavailable |

```js
await capillaryTest.menu("reset");
const count = await capillary.invoke("read");
if (count !== 0) throw new Error("The native menu and the renderer disagree");
return { count };
```

An action can start additional work. Wait for the relevant state or event before inspecting its outcome. [Ink’s full test](../examples/ink/tests/smoke.js) waits for the inspector, changes its comparison, closes it, and reopens it from the menu. Never depend on this driver in application code. It is excluded from release and development builds.

For a repeatable file test, select the temporary file once per operation. All windows in the same test launch share this file. The app still needs the corresponding Blood permissions. The native host performs its normal disk I/O and encoding checks.

```js
const id = capillary.window.id;
await capillaryTest.useTestFile(id);
await capillary.dialog.saveText("notes.txt", "My notes");
await capillaryTest.useTestFile(id);
const file = await capillary.dialog.openText();
if (file.text !== "My notes") throw new Error("Text changed");
return file.name;
```

## Development commands

| Command | Use |
| --- | --- |
| `capillary new Board --template pulse` | [Share state across windows and native controls](state.md) |
| `capillary dev --live` | [Preserve compatible Blood sessions](live-blood.md) on macOS and Linux. Windows restarts |
| `capillary modules` | Add local ES modules for [navigation and dependencies](state.md) and [Cloud](server.md). Refuses to replace an existing directory |
| `capillary network init` | Create a [network worker](network.md) endpoint file |
| `capillary migrate electron ../OldApp -o ../NewApp` | [Analyze and scaffold](migrate.md) a separate app |
| `capillary docs build` | Generate a standalone, searchable `build/site/index.html` and individual pages for hosting |
| `capillary sdk package` | Package the Git index as a [portable SDK](sdk.md) |
| `capillary sdk verify FILE` | Check SDK archive contents and SHA-256 |
