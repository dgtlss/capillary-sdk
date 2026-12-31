# Native renderer

Use `"renderer": "native"` to build desktop windows from Blood. Arrange controls in rows, put a selectable list next to an editor, and update the visible fields as the selection changes. Blood declares the windows, handles input and supplies the values. The host creates AppKit, GTK or Win32 widgets. It compiles without a browser SDK, creates no webview, and ships no HTML, JavaScript bridge or frontend assets. The default renderer for existing projects stays unchanged.

## Start with a working app

```sh
./capillary new MyMeasure --template plain
./capillary test MyMeasure
./capillary smoke MyMeasure
./capillary dev MyMeasure
./capillary package MyMeasure
```

The [Measure example](../examples/plain/src/main.blood) converts a pixel count and print density to centimetres or inches. Type `1200` at `300` pixels per inch to get `10.16 cm`. Move the print scale slider to 50% to get `5.08 cm`. A progress bar shows how much of a portrait A4 sheet's width the print would use, capped at 100%. The Reset button and the File menu shortcut use the same handler. Changes to Blood restart the development process.

For a larger example, run [Takebook](../examples/native/README.md). Select one of six sample recordings, edit its notes and mark it Keep or Cut. The edit list and progress bar update immediately. Search names and notes with Return, or choose Next Pending to continue through the queue. The sample keeps edits in memory for one session.

```sh
./capillary test examples/native
./capillary smoke examples/native --minimum
./capillary dev examples/native
```

Use Blood 0.0.26 and the platform's usual native toolchain. The native build checks its own renderer dependencies. Run `capillary doctor --native` to check the native toolchain without requesting the WebView2 SDK or WebKitGTK. The first Windows build downloads the pinned JSON header if missing.

| Platform | Required for the host | Rendering |
| --- | --- | --- |
| macOS 15+, Apple Silicon | Clang and the macOS SDK | AppKit with the standard application, edit and window menus. Settings open with Command-comma. |
| Linux | Clang and Clang++, pkg-config, GTK 3.24+, nlohmann JSON headers | GTK 3. On Ubuntu install `clang pkg-config libgtk-3-dev nlohmann-json3-dev`. For headless smoke tests use `xvfb-run -a`. |
| Windows 10/11 x64 | Visual Studio 2022 x64 C++ Developer Shell, Windows SDK, LLVM | Win32 common controls. The first build downloads the pinned, checksum-verified JSON header. No WebView2 SDK or Runtime is required. |

## Declare the form in Blood

Set the renderer in [capillary.json](../examples/plain/capillary.json). A project only needs the manifest and its normal Blood `src/` package. Here is a complete counter for `src/main.blood`.

```blood
namespace app

@derive(Copy)
pub struct State { count: u64 = 0 }
pub fn start() -> State { State {} }

pub fn configure() -> capillary.App {
    capillary.App { windows: [
        capillary.Window {
            title: "Counter", width: 340, height: 160, min_height: 140
            controls: [
                capillary.Control { id: "total", kind: "label", label: "Count", value: "0" },
                capillary.Control { id: "add", label: "Add one" }
            ]
        }
    ] }
}

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails { std.json.Bad } {
    if req.kind == .Control && req.name == "add" && req.decode<str>()?.is_empty() {
        state.count += 1
        ui.control(req.window, "total", "${state.count}")
    }
    capillary.empty()
}
```

Each window needs at least one widget. Control IDs are unique within a window, including across groups. Each group holds at most 64 controls. The host sends `.Control` with the window ID in `req.window`, the control ID in `req.name` and the new string in `req.decode<str>()?`.

| Kind | Value |
| --- | --- |
| `button` (default) | Empty string when pressed |
| `text`, `search` | Current single-line text on each edit |
| `list` | A scrolling single-selection list. Set `items` and `value` as for a popup. Selecting a different row sends its exact string. |
| `editor` | Editable, wrapping multiline plain text. Each edit sends the full text with LF line breaks. |
| `memo` | Read-only, selectable multiline text. Supports the same values as `editor`. |
| `heading` | A section title from `label`. Leave `value` empty. |
| `toggle` | `"true"` or `"false"`. Set the initial value explicitly. |
| `select`, `dropdown` | An exact, case-sensitive match from 1–128 unique `items`. Set the initial value explicitly. Both use a native single-choice popup. |
| `slider` | An integer string from `"0"` to `"100"`. Moving the thumb or pressing an arrow key sends the new position. |
| `progress` | Read-only progress bar. Set an integer string from `"0"` to `"100"`. |
| `label` | Read-only output available in `controls`. The caption comes from `label`, the displayed result from `value`. |

Use `list`, `editor`, `memo`, `heading`, `dropdown`, `slider`, `progress` and `label` only in `Window.controls` with the native renderer. Use `select` for the same popup in `toolbar`, `sidebar` or `settings`, including in hybrid windows. Set both slider and progress values explicitly, using ASCII digits without leading zeros, signs, decimals or a percent suffix.

Text values allow up to 4,096 UTF-8 bytes. NUL and CR are invalid. Only `editor` and `memo` allow LF. Win32 converts between LF and the native edit control’s CRLF. Disabled controls, headings, labels, memos and progress bars cannot originate input. Use `ui.control(window, id, value)` to change a widget silently or set the control's `state` key and call `ui.publish(key, value)` to update every bound widget. Publish string values. Bound controls receive the latest value when a window opens. See [shared state](state.md).

The session receives `.Started`, `.Ready`, focus changes, `.Menu`, `.Control`, `.Closed` and `.Quitting`. Use `ui.open`, `ui.close`, `ui.title` and `ui.quit` for window management. Hidden windows are created on demand. The handlers execute synchronously on the UI thread. Keep them short. Effects apply in order after a successful reply. A programmatic change never triggers another `.Control`.

## Lay out a review window

In `Window.controls`, give consecutive controls the same nonempty `row` identifier to divide the available width equally. Each row accepts up to four controls. A new row starts below the tallest field in the previous row. Leave `row` empty for the original single-column layout. A heading always occupies its own line. Do not reuse a row name after another row or field intervenes.

```blood
controls: [
    capillary.Control { id: "section", kind: "heading", label: "Review" },
    capillary.Control { id: "take", kind: "list", label: "Recording", row: "detail",
        items: ["Station", "Market"], value: "Station", height: 180, submit: "keep" },
    capillary.Control { id: "notes", kind: "editor", label: "Notes", row: "detail",
        value: "First bell\n00:04", height: 180 },
    capillary.Control { id: "keep", label: "Keep Take", row: "actions" },
    capillary.Control { id: "next", label: "Next Pending", row: "actions" }
]
```

A list, editor or memo has its own vertical scroll area. Its `height` excludes the caption and accepts 64–1,024 logical units, with zero or omission choosing 144. Rows share width as the window resizes and keep their column count. Set a realistic `min_width` for the longest captions and buttons. The window scrolls vertically when content exceeds its height.

Set `submit` on a `text`, `search` or `list` control to the ID of an enabled button in the same `controls` array. Return in that field or activation of a list row (including double-click) dispatches the button’s usual `.Control` request with an empty string. Ordinary edits and selections still send their own ID and value. In the snippet, selecting Market sends `take` with `"Market"`. Pressing Return then sends `keep` with `""`. Return in an editor inserts a line break.

List items are declared at startup. Change the selection with `ui.control` or a state binding. Update the other fields in the same handler, since programmatic selections do not send a second event. See [Takebook’s handler](../examples/native/src/main.blood).

## Keyboard and assistive technology

Give each control a short, descriptive `label`, including units where needed. AppKit and GTK expose the label as the accessible name and associate the caption with the field. Win32 places the static caption immediately before the corresponding common control for screen readers. Native widgets provide their roles and values. The progress bar stays outside the Tab order. Pair it with a text result when the exact quantity matters.

Use Tab and Shift-Tab to move through enabled inputs. On macOS enable Keyboard navigation in System Settings → Keyboard to include all controls. Use the arrow keys to select a popup item or adjust a slider, and Space to activate a focused button or checkbox. Check focus visibility at the minimum window size and listen for names, values and changes with VoiceOver, Orca or Narrator.

## Exercise the installed widgets

`capillary smoke` builds a test host, starts a fresh process with a temporary result directory and reads [tests/smoke.json](../examples/plain/tests/smoke.json) when present. With no script it checks startup and reports the initial widget values. Each step can operate one enabled control, assert values, or both. An example for Measure is

```json
[
  {"control": "pixels", "value": "1200", "expect": {"width": "10.16 cm"}},
  {"control": "scale", "value": "50", "expect": {"width": "5.08 cm", "paper": "24"}},
  {"control": "scale", "key": "left", "expect": {"scale": "49", "width": "4.98 cm"}},
  {"control": "reset", "expect": {"pixels": "2400", "width": "20.32 cm"}}
]
```

Use string values and up to 128 steps. A slider step can supply `"key": "left"` or `"key": "right"` in place of `value` to exercise the widget's keyboard handling. Use `"key": "enter"` on a field or list with `submit` to exercise activation. Supply the value and key in separate steps. Encode line breaks as `\n` in editor values and memo expectations. You can assert the value of any widget in `expect`. See [Takebook’s script](../examples/native/tests/smoke.json).

`--script path.json` selects another script. `--window id` targets a particular window, opening it if hidden. It skips the project's default script, so pass `--script` for that window. `--minimum` selects the declared minimum size. `--repeat`, `--timeout` and `--report` work across platforms. On macOS add `--appearance dark --snapshot form.png` to capture the content area. Treat tests as trusted app code. A fresh process does not isolate filesystem or network calls made by your Blood handler.

## Scope

- Windows stack individual fields and rows vertically, with captions for inputs and outputs. Existing `toolbar` and `sidebar` groups appear above `controls`. GTK and Win32 show `settings` below the form. AppKit uses a separate Settings panel associated with the active window.
- The window's default `page` field is ignored. Leave web commands and permissions empty. Renderer events and broadcasts have no web listeners. Frontend, desktop extension, services, updates, compute and buffer manifests are unsupported.
- Title bar customizations and vibrancy depend on the platform. AppKit supports a hidden title and vibrancy. GTK and Win32 retain the system window frame. Keep `quit_on_last_close` enabled on Linux and Windows because these hosts have no Dock reopen action.
- No host links a browser. In testing on macOS 27.3, AppKit loaded WebKit indirectly through system Writing Tools when a text field received keyboard focus. The same app launched without either WebKit or JavaScriptCore loaded. This renderer never creates an embedded browser or executes page scripts.

## Measure a release

```sh
./capillary package examples/plain
swift tests/plain_benchmark.swift 7
```

The macOS probe launches the packaged binary, polls for its first on-screen layer-zero window, and samples resident memory 500 ms later. It checks the warmup process with `vmmap` for loaded WebKit or JavaScriptCore images. The seven measured launches exclude the warmup. The public `capillary profile` command measures a different interval inside an instrumented smoke build, from host entry to widget readiness.

Before the scale slider and page width indicator were added, Measure occupied 276,024 bytes installed on one Apple Silicon Mac running macOS 27.3, including a 272,736-byte release executable. The ZIP was 133,204 bytes. Median time to the first visible window was 162 ms. Median RSS was 60.2 MiB, including shared mappings. The warmup process had a 24.8 MiB physical footprint. These measurements describe that earlier app, machine and OS build.
