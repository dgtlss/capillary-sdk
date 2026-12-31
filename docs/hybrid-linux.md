# Native controls on Linux

Capillary builds the GTK 3 controls into the host when a window requests a toolbar, sidebar, settings, a custom title bar or vibrancy. The main content remains a WebKitGTK view. Try [the hybrid example](../tests/hybrid/src/main.blood) with `./capillary run tests/hybrid`.

## Window layout

- A standard window keeps the desktop title bar and places the toolbar below the menu. With `titlebar: "unified"`, a GTK header bar holds the toolbar and the desktop’s window buttons. With `titlebar: "hidden"`, GTK removes the window decorations. **File → Close Window** and **Ctrl+W** still work.
- The sidebar sits to the left of the webview. The sidebar and toolbar scroll when space is tight. The configured width, height and minimums describe the webview in GTK logical units. Leave room on the display for the surrounding controls.
- A nonempty `settings` list adds **File → Settings…** and **Ctrl+,** to that window. Closing the Settings panel preserves its fields. Closing its owner destroys the panel. Reopening the owner starts with the declared values.
- With `vibrancy: true`, a composited desktop with an RGBA visual can show the desktop through a translucent theme background. Use a transparent page background to see it through WebKit. GTK 3 provides no portable background blur. On an uncomposited display the background stays opaque.

## Values and events

Each control ID belongs to its window. A user action reaches Blood as `.Control` with the window ID in `req.window`, the control ID in `req.name` and a JSON string decoded by `req.decode<str>()?`.

| Kind | GTK widget | Value |
| --- | --- | --- |
| `button` | Button | Empty string on each click |
| `toggle` | Toolbar toggle or check button | `"true"` or `"false"` |
| `search` | Search entry | Current single-line text |
| `text` | Entry | Current single-line text |
| `select` | Combo box | Selected string from `items` |

Text and search entries send changes as you type and accept up to 4096 UTF-8 bytes. Set a value from a Blood handler with `ui.control(req.window, "query", "Inbox")`. Initial values and these updates produce no control event. A disabled control still accepts a Blood update.

## Testing

From the SDK root, run the [Linux test](../tests/linux-hybrid.sh) in a desktop session or use Xvfb.

```sh
dbus-run-session -- xvfb-run -a tests/linux-hybrid.sh
```

This runs the [shared smoke script](../tests/hybrid/tests/smoke.js) and checks the GTK widgets, title bars, content size, settings shortcut and window lifecycle. In a smoke script, `await capillaryTest.control("main", "compact")` flips the toggle. Pass a third string argument to set a specific value. Read the widget with `await capillaryTest.controlValue("main", "compact")`. Wait for the resulting application event separately if you need to check the Blood handler’s work. Smoke snapshots capture the webview only.
