# Host contract

The platform-neutral runtime is a Blood package in [core](../core). The application and [bridge](../bridge/abi.blood) compile together into one native library. Blood generates the host header during that build. There is no resident interpreter or RPC server.

1. The adapter calls `cap_create` to validate the app configuration and construct its state. The returned 64-bit token is an opaque generation-checked handle to a shared Blood box.
2. The host supplies the actual window id and event kind. Only the method and JSON payload come from the renderer. Keep a serial queue for each session. A shared box may move between workers but rejects concurrent access.
3. Blood validates requests, checks per-window permissions and dispatches application commands. Only a successful handler can submit UI actions. Platform operations are normalized to specific fields before crossing back to native code.
4. `cap_deliver` in [native/runtime.c](../native/runtime.c) copies a borrowed result while the export is active. Tag 0 carries an immediate reply, tag 1 a validated native request and tag 2 an ordered action batch with its reply. For a [binary publication](buffers.md), tags 3 and 4 supply the slot name and bytes before the reply. The adapter owns each packet until `cap_release`.
5. Drain work before `cap_destroy`. Check the thread-local Blood trap status immediately after each call. Invalid handles produce no result and must never be retried as a fresh command.

The renderer is an untrusted boundary. A host must bind a webview to its declared local document, reject other frames and navigations, limit pending calls, enforce resource containment, and treat event data as data. Blood handlers and bundled application code are trusted. The framework does not provide an OS process sandbox for the native app.

## Optional execution paths

The [dataset](dataset.md), [search](search.md) and [scene](scene.md) packages compile into the app when requested. A regular handler owns its session while handling a request. For independent work, the [compute pool](compute.md) calls a separate Blood export with no session token. The host limits active and pending work. Large typed outputs can travel through the [buffer transport](buffers.md). The renderer receives a snapshot with a fixed layout.

In [native mode](plain.md) an AppKit, GTK or Win32 adapter renders the declared widgets directly. It sends control events into the same Blood session and applies effects on the UI thread.

## Native controls

The CLI checks window declarations before linking the native host. A toolbar, sidebar, settings, custom title bar or vibrancy enables the [hybrid host](hybrid.md). Local macOS builds may reuse an unchanged project’s [cached bridge](performance.md). The built executable reports its actual configuration before packaging. The CLI checks that the requested native features match.

A native action enters the same serialized session as renderer commands. The platform supplies the owning window, control ID and JSON string. The core accepts only enabled, declared controls with valid values. Blood can send events to the page and silent changes to native controls in the same ordered batch. A renderer call always enters as an invocation, so it needs an explicit command or a service grant.

## Local resources and privileges

On macOS every window uses an ephemeral WKWebView with a custom scheme handler. The application only allows main-frame navigation to the declared local entry page. It checks the sending webview, main frame and document URL before accepting each IPC message. Popups, media capture and the unrestricted HTML file picker are disabled. Only specific Blood grants unlock the native methods described in the [renderer API](renderer.md).

The host serves a restrictive Content Security Policy with each HTML document. Keep scripts and styles in separate local files. Local fetches are supported. Frames, inline scripts, forms, remote connections and embedded plug-ins are blocked. Browser security policies and bridge permissions complement each other. A script already trusted by the page can exercise every grant of that window.

The shared file layer opens each component relative to the previous directory descriptor and rejects symlinks, hidden entries, directory traversal and non-regular files. App-local store keys map to hex filenames to preserve case on Mac volumes. Writes replace a private temporary file atomically. On macOS the store lives in `~/Library/Application Support/<app-id>/Store/`. User-selected open panels accept UTF-8 text up to 1 MiB with no NUL bytes.

The native adapter allows up to 64 pending requests per window. All windows together share a limit of 128 outstanding requests and 8 MiB of in-flight JSON input. A full queue returns `busy`. A serial queue handles Blood state changes and storage operations off the UI thread. AppKit actions are applied on the main thread. Keep handlers short since a slow handler delays other commands. Each call carries the source window’s generation. When a document reloads or its window closes and reopens, stale replies and UI effects are dropped. State mutations already made in Blood are retained. JS receives structured replies and events. Event names and payloads are passed as values to a fixed JavaScript function.

## Optional host services

The same window checks apply to service requests. After Blood validates the command and grant, the native host checks the packaged service configuration and validates individual arguments. An app with no services omits the service implementation. Enabling any service compiles the platform service module. Only configured operations can run.

On macOS and Windows the app worker schedules HTTPS and helper calls on a separate queue. They share the request budget and window generation checks with ordinary calls. Await a result before dispatching a dependent action. The host drops queued background work at exit and waits for active operations, subject to native timeouts. Helpers are trusted native code running under the user's account. Use a narrowly scoped interface for each one.

## Linux host

WebKitGTK uses an ephemeral context, a per-window content manager and an isolated one-thread work queue. The script message callback has no sender frame field. The top-frame bootstrap closes over a fresh per-view token which must prefix each IPC message. The token never appears on the public API. The host also checks the current URI and blocks new-window navigation, browser permissions and the default HTML file picker. Only the declared document and its fragment URLs are accepted as navigations.

The Linux store is under `$XDG_DATA_HOME/<app-id>/Store/` or `~/.local/share/<app-id>/Store/`. Menu shortcuts use Control. The platform adapter shares the same native file layer, Blood package, C header and renderer script with macOS. No network ports are opened. The smoke executable uses a disposable storage directory, launches with its own application instance and records navigation timing and script results as JSON.

## Windows host

The [Win32 adapter](../native/windows/main.cpp) loads `Capillary.dll`. Blood 0.0.26 supports `cdylib` on Windows. The [DLL callback](../bridge/deliver.c) forwards each borrowed result through a function pointer supplied by the executable. Allocation and release stay in the same C runtime. The app keeps one Blood session on a serial worker. The UI thread owns windows and WebView2 controllers. Native file pickers have their own COM apartments so they can wait for user input without blocking renderer requests.

Each window has an InPrivate WebView2 controller. The [local resource handler](../native/windows/webview.inl) intercepts requests before navigation, serves packaged GET requests under `https://capillary.invalid/` and answers other requests with a local error. The host checks both the sending and current document URLs. It blocks frame navigation, popups, downloads, external protocols, browser permissions and default file choosers. The [message adapter](../native/windows/transport.js) correlates asynchronous replies by document and request id. Window identity and permission checks stay in native code and Blood.

The [Windows file layer](../native/windows/files.cpp) opens path components relative to checked directory handles. It rejects reparse points and uses atomic replacement for writes. The store is under `%LOCALAPPDATA%\<app-id>\Store`. See [Windows platform details](windows.md#platform-details) for runtime and filesystem requirements.

## Opt-in updates

[Automatic updates](updates.md) live outside the renderer. The macOS native host uses a pinned Sparkle framework and a signed appcast for configured releases. Windows uses an OS-managed App Installer subscription to a signed MSIX. The webview’s local navigation and network policy stays unchanged. With an Updates grant, page scripts can request a check. File replacement stays in the native updater.

## Testing a release

`python3 tools/verify.py` builds fresh projects in temporary directories. It compares the files in each archive against the release directory, verifies the Mac signature and checks the packaged declarations against `capillary inspect --json`. It also checks that debug scripts and development overrides are absent from releases.

The [launch probe](../tests/launch) runs from an unpacked production archive. A Blood `.Ready` handler sends an event after `.Started`. JavaScript fetches a packaged stylesheet, checks the exposed API and sends a report back through the bridge. Blood requests termination and writes the report only during `.Quitting`. This exercises the production entry point, its assets and the shutdown sequence independently of the smoke driver.

## Command dispatch

The [Blood bridge](../bridge/abi.blood) owns a shared publication store per session. The host supplies the sender for reads and every command in a batch. [Batch preflight](../core/commands.blood) uses the regular grant checks for every command. [State delivery](../core/state.blood) expands publications into targeted events and native control actions, validates the combined packet and then swaps the store. Successful events are transient. A subscriber recovers the latest publication with an authorized read.

The [live loader](live-blood.md) is a separate development build. Packaged apps keep the ordinary static bridge on macOS and Linux and the normal DLL on Windows. The [Cloud client](server.md#desktop-cloud-client) is optional and uses existing grants. The separate [network worker](network.md) runs only from trusted CLI jobs. The renderer CSP still allows local connections only.
