# Native controls on macOS

Declare controls on a [Blood window](blood.md) to put AppKit controls around its WKWebView. Capillary includes the native code in development, smoke and release builds when a window declares controls, a custom title bar or vibrancy. No extra permission or renderer command is required.

Run `./capillary run tests/hybrid` from the SDK root to try the [example](../tests/hybrid/src/main.blood). Click **Inbox** in the sidebar. Blood sets the toolbar search field to “Inbox” and sends an event to the page. Press **⌘,** to edit the name, compact mode and sort order in Settings.

## Place controls

- **Toolbar** uses an `NSToolbar` with controls in declaration order. As the window narrows, AppKit moves items into the overflow menu. Text and search items in that menu open an editing sheet.
- **Sidebar** uses a resizable, scrollable pane in an `NSSplitViewController`. The system sidebar button hides and restores the pane. The configured width and height describe the initial webview area in points. Allow extra display space for the sidebar and toolbar.
- **Settings** adds **Settings…** to the application menu. Each window with settings owns a separate panel. The menu prefers the key window or its panel, then the main window, then the first open window with settings in declaration order. Closing the panel preserves the controls. Closing the owner closes its panel and discards its values. To persist a setting, save it in Blood and restore it when the window opens.

The default `titlebar: "standard"` lets AppKit choose the toolbar layout. Set `titlebar: "unified"` to place the window title alongside the toolbar. With `titlebar: "hidden"`, the title and separator disappear and the title bar becomes transparent. The native window buttons and drag area remain available.

Set `vibrancy: true` to place an `NSVisualEffectView` behind the webview. Leave the page background transparent where the material should show through. Opaque CSS backgrounds cover it. Appearance and Reduce Transparency are controlled by macOS.

## Handle changes

Give each control a unique ID within its window, a label and a kind. User actions arrive as `.Control` requests. Read the window from `req.window`, the ID from `req.name` and the string value with `req.decode<str>()?`.

| Kind | AppKit control | Value |
| --- | --- | --- |
| `button` (default) | Push button | `""` on each click |
| `toggle` | Checkbox | `"true"` or `"false"` |
| `search` | Search field | Current single-line text |
| `text` | Text field | Current single-line text |
| `select` | Pop-up button | Selected string from `items` |

Supply an initial `value` for toggles and selections. Text and search fields send edits as you type and accept up to 4,096 UTF-8 bytes. Use `enabled: false` to prevent user interaction. Blood can still update a disabled control.

Call `ui.control(req.window, "query", "Inbox")` to set a control on an open window. The update takes effect after a successful handler reply. Initialization and programmatic changes never send another `.Control` request.

## Test a window

Run `./capillary smoke tests/hybrid` for the [end-to-end smoke test](../tests/hybrid/tests/smoke.js). In a smoke script, `await capillaryTest.control("main", "compact")` flips the toggle. Pass `"true"` or `"false"` as the third argument to set its state explicitly. Read the native value with `await capillaryTest.controlValue("main", "compact")`. Wait separately for any effects from the Blood handler. Smoke snapshots show the webview only.

For AppKit checks, run `tools/check-core.sh` once to build the core library, then `tests/macos-hybrid.sh`. It checks the native views, keyboard shortcut, window ownership and event delivery at the declared and minimum sizes.
