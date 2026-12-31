# Component reference

Use the [interactive gallery](https://usecapillary.com/ui) to try each example, or run `capillary docs build` to include the examples from [the SDK](../ui/examples) in the searchable offline reference. The [UI guide](ui.md) covers setup, framework adapters, the twelve basics and the workspace controls.

## Load a component

Run `capillary ui add card` in a project. Put these lines in your page and the JavaScript below in `example.js`. Change both occurrences of `card` to the component name you installed. The examples in this reference only need the core and their own script and stylesheet.

```html
<link rel="stylesheet" href="capillary-ui/ui.css">
<link rel="stylesheet" href="capillary-ui/card.css">
<script defer src="capillary-ui/ui.js"></script>
<script defer src="capillary-ui/card.js"></script>
<script defer src="example.js"></script>
<div id="example"></div>
```

```js
CapillaryUI.theme();
const host = document.getElementById("example");
```

Append one component example after those two lines. Each example takes ownership of its host. Call `control.destroy()` when removing the component. Place independently mounted controls in separate elements.

## Desktop integration

Native menus and the system tray are experimental renderer companions. Configure actual menu items in [Blood](blood.md) and set up the tray in [macOS](desktop-mac.md) or [Windows](desktop-windows.md) desktop settings. Handle the declared menu IDs in Blood. To update the renderer, emit a string event to the appropriate window and subscribe with the same event name. For example, forward the ID of a declared menu command to the main window using `ui.emit("main", "menuAction", req.name)` in the menu handler.

```js
const control = CapillaryNativeMenu(host, {
  event: "menuAction",
  items: [{ id: "inbox", label: "Show inbox" }],
  onAction: id => console.log(id),
});
```

The preview buttons only call the renderer callback. Keep privileged work behind explicit Blood commands. File picking uses browser files or the [granted native dialogs](renderer.md). App-local file browsing requires the filesystem service or a listing callback. Your app owns download transport, storing preferences and persisting history across restarts.

The experimental terminal displays plain text and sends submitted lines to a callback. It provides no process launcher, shell, ANSI emulation or PTY. By default it retains 2,000 complete lines and 50 commands in memory. Each displayed line is limited to 8,192 UTF-16 code units. Set `history: 0` to disable command recall. Avoid entering secrets.
