# Native controls on Windows

Declare the controls in Blood on the window that owns them. The Windows host places a horizontal toolbar above WebView2, a sidebar on its left and settings in a separate window. **File → Settings…** or **Ctrl+,** opens the current window’s settings. Escape or Ctrl+W hides them. Values persist until the owning window closes. Each panel contains Win32 child windows. WebView2 still loads the window's usual page.

```blood
pub fn configure() -> capillary.App {
    capillary.App {
        windows: [capillary.Window {
            title: "Library", width: 720, titlebar: "unified", vibrancy: true
            toolbar: [
                capillary.Control { id: "save", label: "Save" },
                capillary.Control { id: "query", label: "Filter", kind: "search" }
            ]
            sidebar: [capillary.Control { id: "inbox", label: "Inbox" }]
            settings: [
                capillary.Control { id: "name", label: "Name", kind: "text" },
                capillary.Control { id: "compact", label: "Compact", kind: "toggle", value: "false" },
                capillary.Control {
                    id: "sort", label: "Sort by", kind: "select"
                    items: ["Name", "Date"], value: "Name"
                }
            ]
        }]
    }
}
```

The CLI enables the hybrid host only for apps using native controls, a custom title bar or vibrancy. No desktop permission or renderer script is needed. The [Windows build prerequisites](windows.md#prepare-a-development-machine) are unchanged.

## Handle changes

A native interaction reaches the usual Blood handler as `.Control`. Use `req.window` and `req.name` to identify the window and control. Decode the value as a string. For example, this handler fragment updates the search field when the user clicks Inbox and publishes the selected sort order to the page.

```blood
if req.kind == .Control {
    let value = req.decode<str>()?
    if req.name == "inbox" { ui.control(req.window, "query", "Inbox") }
    if req.name == "sort" { ui.emit(req.window, "sortChanged", value) }
}
```

| Kind | Win32 control | Value |
| --- | --- | --- |
| `button` (default) | Push button | Empty string on click |
| `toggle` | Check box | `"true"` or `"false"` |
| `search` | Single-line edit with a cue banner | Current text on each edit |
| `text` | Single-line edit | Current text on each edit |
| `select` | Drop-down list | Exact selected item, including case |

Give each control a unique id within its window. Declare an explicit initial value for toggles and selects. Text is limited to 4096 UTF-8 bytes. A disabled control (`enabled: false`) can still receive a Blood update. `ui.control(window, id, value)` changes the live control silently. Closing a window destroys its controls. Restore any saved values on `.Ready` when reopening it.

## Layout and appearance

- Width, height and minimum dimensions describe the web content in device-independent pixels. Allow extra space for each native panel. Empty groups take no space. Overflowing toolbars scroll horizontally and side panels scroll vertically.
- Tab and Shift+Tab move between enabled controls and the page. The host scales the controls and system message font when moving between displays.
- `standard` uses the system caption. `unified` keeps the caption buttons and menu, makes unused toolbar space draggable and requests a matching caption colour where supported. `hidden` removes the caption and leaves a draggable strip when the toolbar is empty. **Ctrl+W** still closes the window.
- `vibrancy: true` requests the Windows 11 Mica backdrop in place of a custom caption colour. Windows version, accessibility settings and system policy determine its appearance. Older systems retain the default frame. The web page and standard controls stay opaque.

## Test on Windows

From the x64 developer prompt, run the shared [hybrid fixture](../tests/hybrid/src/main.blood).

```bat
.\capillary.cmd smoke tests\hybrid
```

Smoke scripts can operate the native controls directly.

```js
await capillaryTest.control("main", "save");
await capillaryTest.control("main", "query", "Crème 🌍");
await capillaryTest.control("main", "compact", "true");
await capillaryTest.control("main", "sort", "Date");
if (await capillaryTest.controlValue("main", "sort") !== "Date") throw Error("Unexpected sort");
```

Omit a toggle's value to flip it. Unknown ids, disabled actions and invalid selections reject the call. The action finishes after the native interaction. Wait for an app event or poll the expected state when checking asynchronous Blood effects. Smoke snapshots capture the WebView2 surface only.

The [Win32 probe](../tests/windows_hybrid.cpp) also exercises native control notifications, silent updates, case-sensitive choices, layout and window recreation without launching a browser.
