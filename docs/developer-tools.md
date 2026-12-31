# Developer tools

Download the VSIX from [GitHub Releases](https://github.com/dgtlss/capillary-sdk/releases/latest) and choose **Extensions → Install from VSIX**. Use **Check Toolchain** to diagnose missing dependencies, **Open Project in Studio** to profile the current app and **Open Developer Guide** to return here.

The CLI points to the relevant guide when a command fails. Invalid JSON reports a filename, line and column. A misspelled setting such as `profiel` suggests `profile`. Diagnostics go to standard error so scripts can still read JSON from standard output.

## Generate a renderer contract

With the SDK on PATH, create a counter and inspect its generated declarations.

```sh
capillary new Meter
cd Meter
capillary types --stdout
capillary types
capillary types --check
```

`capillary types [project]` runs the same Blood configuration and validation as [inspect](cli.md). Run it only on trusted projects. It stages an isolated temporary workspace, so the command can run alongside `capillary dev`. It writes `capillary.generated.d.ts` in the project root and refuses to replace a hand-written file. Neither opening a project nor running the app regenerates the file. Run the command again after editing Blood contracts.

Include both `capillary.d.ts` from the scaffold and `capillary.generated.d.ts` in the TypeScript compilation. The generated file extends the command and event interfaces in the [renderer SDK](renderer.md). Remove overlapping manual signatures before including it. For an older project, copy the matching [SDK declarations](../renderer/capillary.d.ts) to the project root.

Save this example as `meter.ts` alongside the declarations.

```ts
const stopListening = capillary.on("changed", count => console.log(count.toFixed()));
capillary.invoke("change", 1).then(count => console.log(count.toFixed()));
capillary.invoke("read").then(count => console.log(count.toFixed()));
// @ts-expect-error Blood decodes a number here
capillary.invoke("change", "one");
// @ts-expect-error this command is absent from the window declaration
capillary.invoke("clear");
```

With TypeScript installed, check the example without emitting JavaScript.

```sh
tsc --strict --noEmit --target ES2022 --module esnext capillary.d.ts capillary.generated.d.ts meter.ts
```

Commit the generated declaration if you use `capillary types --check` in CI. The check exits unsuccessfully if the file is missing or differs from a fresh generation. Use `--stdout` to review a contract without writing it.

Commands default to the union of all windows. To target a renderer with narrower grants, use the same window id for generation and checking. From the parent directory of Meter, try the secondary window in Ink.

```sh
capillary new Studio --template ink
capillary types Studio --window contrast
capillary types Studio --window contrast --check
```

`--window` restricts application commands. Events remain app-wide. The runtime enforces permissions and input validation independently. For example, the counter takes a number at the bridge and rejects values other than 1 and −1 in its handler.

### How inference works

The generator takes the approved command names from Blood. It follows common `match req.name` branches, simple name guards, and helper functions returning `capillary.Reply`. It reads `decode<T>()`, `capillary.ok(value)`, `capillary.empty()`, literal event names in `emit` and `broadcast`, and direct menu id forwarding. It maps strings, numbers, booleans, structs, `Vec<T>` and `Option<T>` to TypeScript, including types from local Blood packages.

This is source inference. Custom JSON encoders, dynamic dispatch, nested control flow and computed event names can yield incomplete or incorrect signatures. Unsupported types become `unknown`. Review the generated file and add hints to the app's Blood source for ambiguous cases. For example, the following comments describe the counter.

```blood
// @command read () -> i64
// @command change i64 -> i64
// @command reset () -> i64
// @event changed i64
```

Use `()` for an omitted request and `null` for an empty reply. Use a Blood type such as `Vec<Palette>` for a collection. Hints override inference and cannot add command grants. A hint naming an undeclared command fails generation. Hints are developer assertions, so keep them covered by runtime tests.

## Inspect a running app

Run `capillary dev Meter` from the parent directory. Focus the app and press **Control+Shift+I** or **Command+Shift+I** on macOS. If the webview reserves that shortcut, use the same modifiers with **Period**. Repeat the shortcut or use **Close** to stop recording.

1. Expand **Window permissions and commands** to see the current window's Blood grants.
2. Click a counter button. The inspector lists each completed IPC call, reply status and round-trip time in milliseconds. An event row measures synchronous delivery to JavaScript listeners. A denied call shows `forbidden`.
3. To inspect a reply, enable **Show state from the latest app command reply** and change the count. The panel shows up to 4,096 characters from the latest successful declared app command. This can reveal sensitive data. Uncheck the box to hide and discard the preview.
4. Use **Clear** to discard rows, command input, previews and state history. Closing or reloading also discards them. Clearing the panel cannot cancel an operation already sent to the app.

### Run a declared command

Expand **Run an app command**, choose `read`, leave the JSON field blank and click **Run**. A blank input sends `null`. To increment the counter, choose `change`, enter `1` and click **Run**. Invalid JSON stays in the editor for correction. A submitted payload is cleared. Check the status and the IPC row for the result. Enable the reply preview before running if you want to see the returned value.

The picker lists only this window's declared application commands. It is absent if there are none. Each run calls the real `capillary.invoke` with the usual payload limits, validation and permission checks. Commands can write files, change Blood state or trigger other lasting effects. Only run commands you understand.

### Rewind renderer state

Register a small, non-sensitive piece of renderer state with `capillary.debug?.track`. For example, add `<button id="page">Next page</button>` to a local page and run this script after the button loads.

```js
const button = document.querySelector("#page");
let page = 1;
function renderPage() {
  button.textContent = "Page " + page + " · Next";
}
const stopTracking = capillary.debug?.track("pager", {
  snapshot() { return { page }; },
  restore(saved) {
    page = saved.page;
    renderPage();
  },
});
button.onclick = () => {
  page++;
  renderPage();
  capillary.debug?.capture("pager");
};
renderPage();
// Call stopTracking?.() when disposing this view.
```

Open the inspector, expand **Time travel · pager**, and click **Capture** to save page 1. Click the page button twice, then **Rewind**. The button returns to page 2. **Redo** restores page 3. Rewinding and then capturing a new state discards the later snapshots. **Show state** reveals the first 4,096 characters of the selected snapshot as plain text. Restores always receive a fresh copy of the complete snapshot.

- `track` requires a unique name with the same format as a command identifier. Up to 16 tracks may be registered per window. The returned function unregisters the track and discards its history. Registrations survive closing the panel.
- `snapshot()` must synchronously return JSON data. Each track keeps the last 50 captures in memory, up to 16 KiB of UTF-8 JSON each. Keep snapshots small and exclude credentials and personal data. The panel only calls this hook on **Capture** or `debug.capture(name)`.
- `capture` returns `true` on success and `false` for a closed panel, unknown track, busy hook, failed capture or oversized snapshot. A failed capture leaves history intact.
- `restore(value)` updates the live app and can return a promise. Capture and navigation for that track pause until it settles. A thrown error or rejection leaves the cursor in place. The inspector cannot undo partial changes in the hook. Keep restores local and avoid issuing side effects.

### Privacy and build modes

The inspector keeps up to 100 recent IPC and event rows in the open window. Rows show names, status codes and timing. Request payloads, event bodies and error messages stay out of the table. Use non-sensitive names and codes. Native service replies are excluded from reply previews and the inspector has no access to private Blood memory. State previews start hidden. Registered callbacks run in your app, so only return data you intend to make available for debugging. The inspector does not persist snapshots or forward them to the terminal.

Dev and smoke builds forward console messages and uncaught errors to the terminal separately, so keep private data out of application logs. Only dev builds install the inspector and `capillary.debug`. Use optional chaining as above so normal app behaviour is independent of the inspector. Release builds omit both the inspector and terminal hooks.

## Use VS Code

Use Node.js 22 or later and run these commands from the SDK checkout. Packaging downloads the pinned VSCE build tool.

```sh
cd vscode
npm run package
code --install-extension capillary-1.4.0.vsix
```

You can also select **Extensions: Install from VSIX** and choose the package. Open the Meter project folder in a trusted workspace. Run **Capillary: Generate TypeScript Declarations** from the Command Palette and type `capillary.invoke("` in a JavaScript or TypeScript file. The extension suggests names and signatures from the generated file. It also completes events for `on` and `once`.

The [extension guide](../vscode/README.md) covers the CLI path setting, multi-root projects and task commands. Commands run only when selected. The extension contributes basic validation for `capillary.json` and uses the CLI for full project checks.

## Test the tooling

From the SDK checkout, run the following with Blood, Python and Node available. Installing `tsc` on PATH enables the TypeScript compilation checks.

```sh
python3 tests/typescript_test.py
python3 tests/inspector_test.py
node --test tests/inspector.test.mjs tests/vscode.test.mjs
```
