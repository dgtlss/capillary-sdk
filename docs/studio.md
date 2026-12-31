# Capillary Studio

Open [Security Centre](security-centre.md) to review a release. You can also [install a scoped plugin](#install-a-scoped-plugin) into the selected project, [inspect components and plugins](#inspect-components-and-plugins), follow a window’s debug output and compare individual profile samples. You can also [browse plugins online](https://usecapillary.com/plugins), [create a plugin](plugin-authoring.md) or [submit one for review](plugin-registry.md).

Studio is a desktop control panel built with [Blood](../studio/src/main.blood) and the Capillary webview. Run it from a configured [SDK checkout](cli.md#requirements) with a desktop session.

```sh
./capillary studio examples/ink
./capillary studio /path/to/your/project
```

On Windows use `capillary.cmd studio` in the developer shell. Linux needs Zenity for native pickers and confirmations. With no path, Studio opens the working directory if it contains `capillary.json`, otherwise it opens Ink. The launcher builds Studio itself and supervises SDK tasks. Keep it running. Opening the compiled Studio bundle separately shows connection instructions.

![Studio showing Ink source sizes and local outputs on macOS](../studio/artifacts/overview.png)

## Work with a project

Open a project folder with the folder button or Command-O. The project selector keeps folders opened in this session alongside Ink, Pace, Counter and [Ledger](../examples/ledger/README.md). Command-R refreshes files, Command-D starts or stops development, and Command-B requests a build. Use Control on Windows and Linux. With the sidebar focused, use Up, Down, Home and End to change views. Choose System, Light or Dark in native Settings, or cycle through the same choices with the footer button.

- **Overview** shows the project identity, source sizes and most recent outputs. Source sizes cover visible files under the Blood source, package and frontend directories. Check project runs the SDK checker, which executes project code.
- **Security Centre** compares Warden scans and shows window grants, plugin health and OWASP review coverage. A static scan runs no project code. Approve inspection only for a trusted project.
- **Manifest** shows the validated configuration. Generate TypeScript declarations or increment a major, minor or patch version. The SDK rewrites the manifest on a version change.
- **Plugins → Directory** installs scoped packages. **Built-in services** enables and disables SQLite, file system access, secure storage, notifications and single instance mode. Grant required permissions separately in the Blood window declaration. Manage HTTP hosts, bundled helpers and local packages with the CLI.
- **Development** shows the SDK watcher, optional [debug console](#debug-a-running-app) and recent tasks for the current selection. Stylesheets and accepted [module edits](hot.md) can update the current page. Other web edits reload it. Blood edits rebuild the app. Stop the session before changing projects. Closing Studio interrupts the active SDK task.
- **Performance** opens the [profiler](#profile-an-app) for the selected project. **Crash reports** scans for local SDK summaries. Studio never uploads measurements or crashes.

## Install a scoped plugin

1. Select a project and stop any active task. Open **Plugins → Directory**. Studio starts with the SDK’s bundled catalog. **Load live catalog…** asks for native confirmation before fetching the signed public index. **Refresh live…** checks for changes and **Use bundled** returns to the offline copy. A failed refresh keeps the current directory. Studio lists the newest active release of each plugin and disables installation on unsupported hosts or SDKs.
2. Search by plugin, permission or platform. For example, choose **Clipboard** and compare its read and write requests with the selected window draft. Check the publisher, source, checksum and dependencies. Review the source before trusting it. Blood and native code can run with the app’s privileges.
3. Choose **Install** and check the project folder, exact versions, code types, permissions, commands, dependency changes and advisories in the native confirmation. Long reviews span multiple prompts. Cancel at any point to leave the manifest, lock and managed sources unchanged. The live option checks the signed index again and downloads any required sources only after approval.
4. Studio uses the [CLI plugin manager](plugin-manager.md) to pin the displayed version in `capillary.json`, write `capillary.lock` and stage sources under `capillary_plugins/`. It rechecks the project before replacing files and rolls back failed swaps. Installation runs no plugin code and leaves application source, services and window grants alone. Commit the manifest and lock together.
5. Choose **Inspect project plugins** to check the result. Use **Verify or restore** to check an exact pin and restore missing files after review. For modified files, preserve your edits outside the managed tree before restoring. To diagnose conflicts, run the displayed CLI command with `--dry-run`. The CLI also supports ranges, updates and removal.

## Inspect components and plugins

- **Inspector → Components → Inspect project…** runs `capillary inspect --json` after native confirmation. Select a window to see its page, dimensions, visibility, commands, permissions, shared state, compute grants, native controls, toolbar, sidebar, settings and app menu. Control rows include IDs, types and declared bindings. The snapshot omits control values and choices. It leaves designer drafts alone and never loads project HTML.
- **View window logs** opens Development with an exact window filter. Start a confirmed debug session to collect new messages. The inspector also links to the profiler and shows the latest profile’s median startup time when available.
- **Inspector → Plugins** reads direct and transitive requirements from the lock. Choose a package to check its dependencies, which other packages require it and whether its locked hash matches the selected directory entry. Older versions can fall outside the directory. **Verify sources** checks the managed trees against the lock, host and SDK, including unexpected package paths. For all catalog versions and advisories use `capillary audit --strict` with the corresponding registry.
- Choose **Inspect project…** to compare requests with the windows that actually declare each permission or command. Service status comes from the manifest. Review app-wide features separately. These are declaration snapshots. Choose **Inspect again…** after editing Blood. Refreshing the project or changing projects clears the snapshot.

## Design a window and review permissions

1. Open **Window designer**. Start with the new draft or choose **Load from project**. Loading requires native confirmation because it executes the project's Blood configuration through `capillary inspect --json`. A successful load replaces the current project's drafts. The inspector report limit is 128 KiB.
2. Select a window or add one. Set the ID, title, HTML page, dimensions, minimum size, title bar, vibrancy, resizability and launch visibility. The schematic preview shows the relative layout. It never loads the project's HTML.
3. Add a toolbar, sidebar or Settings control. Select a control in the preview to change its kind, ID, label, initial value or enabled state. Select menus take one choice per line. Use Earlier and Later to change the order. Button, toggle, text, search and select controls send [Blood events](blood.md).
4. In **Permissions**, enter the command IDs this window may invoke and check only the grants it needs. Each window starts with its own empty grants. Service hints identify missing manifest configuration. The editor leaves plugins and manifest settings unchanged.
5. Review the generated Blood. **Copy window** copies one complete `capillary.Window { … }` expression, including commands and permissions. **Copy permissions** copies only the `permissions: […]` field. Paste the desired portion into `src/main.blood`, review the change and run Check project. Add handlers for new commands or controls yourself.

Drafts stay in the Studio session across refreshes and project switches. Removing a draft affects only the preview. Closing Studio discards drafts. Neither editor writes project source.

## Build a new app

In **Window designer**, choose **App builder** to use the selected window or **+ Field Kit example** to add a separate draft. Field Kit is a packing list with a toolbar search field, a bag counter and a Settings toggle to hide packed gear.

![Field Kit in App builder with its interactive packing list and checklist editor](../studio/artifacts/builder.png)

1. Choose **Page content** and edit the label or text. In Field Kit, change the checklist to one item per line. The preview updates as you type. Use the type menu and **+ Add** to add headings, paragraphs, checklists, counters, notes or reset buttons. Use Earlier, Later and Remove to arrange the page. Each draft has its own content and accent.
2. Try the preview. Check off an item, filter by name and click **Add bag**. **Restart** restores the initial values. Editing a block or leaving the view also restarts the preview. The page uses the same JavaScript and stylesheet that Studio exports. The surrounding native controls are simulations. No project HTML or Blood code runs in the preview.
3. Choose **Edit window** to set dimensions and add native controls. Select a button and set **App builder action** to report a click, increment the first counter, clear completed items or reset page content. Search fields filter all checklists. Enabled toggles set to true hide completed items. Text fields and selects report their new values on the page. Return to **App builder** to try the changes.
4. Under **New project**, enter a folder and app name and a reverse DNS ID. Click **Choose location…**, select the **parent** folder outside the open projects, then review the full destination in the native confirmation. Studio creates a new directory named after the app. Existing files, directories and links at that name are refused. Cancelling leaves your drafts in place.
5. Studio opens the new project. Choose **Run Dev** to launch it, or use **Development → Run with console…**. Try changing the app's stylesheet while it runs. Use the project picker to return to the original drafts.

The new app starts at version 0.1.0 with one visible window and a fresh `web/index.html`. It includes the selected window's title, dimensions, appearance and controls. Project scripts, other windows, commands, state bindings, plugins and permissions stay in the source project. The launcher validates the draft before opening a picker. Drafts can contain up to 32 blocks, 8 KiB of initial text per block and 128 KiB in total.

Edit controls in `src/main.blood`. Blood sends native control events to `web/main.js`. Initial page content and control actions are data in `web/index.html`, rendered by `web/page.js`. The starter keeps interactions in memory until page reload or quit. Add your own storage for persistent data. Loading window declarations in Designer does not import page data. Run `capillary test` and `capillary smoke` in the generated folder to exercise the window and page.

## Debug a running app

In **Development**, choose **Run with console…** and review the native prompt. Stop an ordinary Run Dev session first. Studio shows timestamped console messages, uncaught renderer errors and watcher milestones, newest first. Filter by window ID or message and choose a level to isolate warnings, errors or watcher activity. Counts reflect the filtered entries. Remove an exact window filter with its × button to see other windows and SDK watcher events. In the running app, press Command-Shift-I or Control-Shift-I to open the [bridge inspector](developer-tools.md).

Only start debug capture for a trusted app. Console text may include private data. Studio keeps up to 80 entries, each shortened to 512 characters, in its private session snapshot. Stopping the watcher leaves the entries available for review. **Clear**, switching projects, starting a new dev run or closing Studio removes the captured entries. Ordinary **Run Dev** shows only watcher status. For full compiler diagnostics, run `capillary dev` from a terminal.

## Profile an app

1. Open **Performance**. Choose **Startup** for the SDK readiness check or **Project smoke test** to exercise the app with its own `tests/smoke.js` (web) or `tests/smoke.json` (native). The test must be a regular file in the project. Each launch runs it once.
2. Select 3, 5 or 10 launches and choose **Run profile…**. Review the project path and workload in the native confirmation. Run only trusted code. Tests can access resources available to the app. Stop any dev session first.
3. Studio runs [`capillary profile`](diagnostics.md#set-performance-budgets) with temporary release and smoke builds. Each launch starts with fresh test storage and has a 30-second timeout. The app needs an initially visible window. **Stop profile** cancels the task. Failed and stopped measurements leave previous results intact.
4. Use the chart menu to switch between startup, host CPU, elapsed time and host memory. Select a launch bar to see its startup, CPU, elapsed time, memory and available phase timings together. **Inspect project** opens the current project declarations. The sample table shows the same launches in order. On instrumented macOS web hosts, each startup bar also shows the measured phases of that launch. Phase labels show separate medians, so they can sum to a different value than median startup.
5. Make a change and repeat the same workload under similar system load. **History** selects the result to review. **Baseline** defaults to the previous matching run. Choose another matching run or **None**. Deltas show the selected value minus the baseline. The dashed line marks the baseline summary for the current chart.

Startup is the median time to navigation completion or native widget readiness, excluding compilation. Navigation can finish before first paint. CPU and elapsed time are the largest per-launch values, including the workload and shutdown. Host memory is the highest observed resident peak. Separate renderer and GPU processes are excluded from host CPU and memory. Release size counts installed files in the temporary release build. See [measurement details and platform limits](diagnostics.md#set-performance-budgets).

**What to investigate** identifies the longest median phase when available. It flags a launch more than 25% and at least 10 ms above the median, and the largest relative increase of at least 5% against a positive baseline. These are investigation prompts. Repeat the measurement to check for system load or one-time setup costs. On hosts without phase timings, compare elapsed time with startup to decide where to look first.

Studio keeps the last 12 successful profiles per project folder in the current session, including across project switches. It shows only records for the current app ID and renderer. Comparisons also require the same launch count and workload type. Check for changes to the test itself before comparing app versions.

**Export JSON…** saves the selected profile to a new file in a folder you choose. It includes the app ID and version, SDK and platform details, release profile, start time, workload type, metrics, samples and available phases. It excludes project paths, test source and output, logs and environment variables. Review identifying details before sharing. Closing Studio clears session history. Exported files remain on disk.

## Browse local data

**Database** shows offline [database helper](database.md) metadata when present. Studio reads up to 1 MiB of configuration and migration files, with limits of 256 migrations and 512 named statements. Only the driver, pool settings, migration filenames and statement names reach the page. Studio never connects to a remote database.

**Choose SQLite file** opens a native picker. Selecting a file authorizes Studio to show its contents, independently of any project plugin or grant. Use a closed, standalone database or a backup. The [reader](../studio/sqlite_browser.py) requires SQLite 3.37 or newer, opens the selected file read-only and refuses linked files, journal or WAL sidecars, and files that change between pages. Close and choose the file again to load a newer copy.

Select an ordinary table and use Previous and Next to page through 25 rows at a time. The preview covers up to 256 tables, the first 32 ordinary columns and 160 characters per text value. Binary cells show byte counts. Views, virtual tables, generated columns and internal SQLite tables are excluded. The page sends table indices and paging actions. It has no path or SQL input. **Close file** or switch projects to clear the current preview from the session snapshot.

## Prepare a release

- **Releases** brings together version, host, signing setup, automatic updates and local channel files. For each channel Studio checks the current host and version's receipt structure and the presence of its listed files. The check does not verify hashes, signatures or publication. Choose **Review** to inspect that channel's destinations and signing action.
- **Builds** builds locally, creates archives and shows up to 100 recent outputs in the project's default SDK directories. This inventory reflects files on disk, so replaced outputs and custom destinations are outside its history.
- **Signing** checks for the presence of local [release defaults](signing.md). Check certificates counts valid Developer ID Application identities on macOS or code signing certificates in the current user's personal store on Windows. The count does not establish whether the configured identity matches, or whether notarization will succeed.
- **Updates** selects stable, beta or nightly for a signed host release. Configure [automatic updates](updates.md) with the CLI. The stable channel uses the base URL and distribution directory. Beta and nightly use their own subdirectories. Signing on macOS sends the app and disk image to Apple for notarization. Studio has no publish action.

## Trust and data

Opening a project reads its local manifest, plugin lock and file metadata, plus a size-limited PNG icon, current host release receipts and offline database metadata when available. Studio accepts manifests up to 64 KiB and inventories up to 20,000 source entries. It skips linked previews and refuses links in source trees. Refresh after editing a manifest outside Studio.

The [launcher](../studio/launch.py) owns project paths and uses a private temporary directory to exchange requests and snapshots with Blood. The renderer selects predefined actions, channel names, version components, built-in services and project indices. For scoped installs it sends the selected project, current session revision and directory row number. The launcher chooses the exact package and registry. Studio limits directory metadata to 256 KiB and projected lock metadata to 128 KiB. Plugin source and README text stay outside the renderer. For new projects it sends bounded draft data to the [generator](../studio/builder.py). It cannot pass shell commands or choose a parent path. The launcher asks for native confirmation before invoking project commands and checks for manifest changes before starting. **Only run commands on trusted projects.** Compiled project code has your local user's access. The launcher keeps inspector JSON separate from compiler diagnostics. It shares renderer log text only for explicitly confirmed debug sessions. Never log credentials or signing secrets.

## Verify Studio

```sh
./capillary test studio
python3 -m unittest discover -s studio/tests
python3 studio/tests/inspector_smoke.py
python3 studio/tests/builder_smoke.py
python3 studio/tests/profiler_smoke.py
./capillary studio examples/ink --smoke --appearance light --snapshot studio/.capillary/light.png
./capillary studio examples/pace --smoke --minimum --appearance dark --snapshot studio/.capillary/dark.png
```

The connected smoke test exercises every view, keyboard navigation, native appearance synchronization, draft editing and validation, interactive preview, channel selection, project switching and refresh. It checks rejection of database paths, SQL and publish arguments. Launcher actions in smoke mode are limited to project selection and refresh. The Python tests use disposable projects and SQLite fixtures and simulate native confirmations. Install Node to include renderer export tests. The [inspector smoke test](../studio/tests/inspector_smoke.py) installs Clipboard in a temporary project, verifies the managed files and compares actual window grants without changing a design draft. The separate [builder smoke test](../studio/tests/builder_smoke.py) drives Studio with a temporary destination, creates Field Kit, verifies its real dev logs after an edit, then tests the generated Blood and native controls. The [profiler smoke test](../studio/tests/profiler_smoke.py) measures Counter twice at startup and once with its smoke workload, checks baseline selection and compares a selected export with the measured report. Pass `--minimum`, `--appearance dark` or `--snapshot build/profiler.png` to check the layout. A direct `capillary smoke studio` checks the disconnected launch state.
