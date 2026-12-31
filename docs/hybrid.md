# Native controls and a web page sharing Blood state

Try `./capillary run tests/hybrid`. Click **Inbox** in the native sidebar. The toolbar search field changes to Inbox and the web page displays the event. The complete [Blood handler](../tests/hybrid/src/main.blood), [page script](../tests/hybrid/web/main.js) and [native smoke test](../tests/hybrid/tests/smoke.js) are small enough to read together.

For a larger application, run `./capillary new ../Cashbook --template ledger`. [Ledger](../examples/ledger/README.md) combines a native search field, export button and Appearance setting with a virtualized transaction grid. No extra process or network service is needed.

## Declare the window

Add controls to the owning window. Leave any unused group empty. Each group supports up to 64 controls. Use unique IDs across all three groups in a window. A different window can reuse an ID.

```blood
capillary.Window {
    title: "Library", titlebar: "unified", vibrancy: true
    toolbar: [capillary.Control { id: "query", kind: "search", label: "Filter" }]
    sidebar: [capillary.Control { id: "folder", label: "Inbox" }]
    settings: [capillary.Control {
        id: "sort", label: "Sort by", kind: "select"
        items: ["Name", "Date"], value: "Name"
    }]
}
```

| Kind | Value contract |
| --- | --- |
| `button` (default) | Empty string |
| `text`, `search` | Single-line string, up to 4,096 UTF-8 bytes |
| `toggle` | String `"true"` or `"false"` |
| `select` | Exact label in `items`. Supply an initial value and 1–128 distinct choices |

Use `enabled: false` for a disabled control. Set `titlebar` to `"standard"`, `"unified"` or `"hidden"`. Window button behavior and optional `vibrancy` follow [AppKit](hybrid-mac.md), [Win32](hybrid-windows.md) or [GTK](hybrid-linux.md). Use visible labels and provide keyboard access to core actions.

## Synchronize state

Inside `handle`, read the originating window, control ID and JSON string. In this example `State` has a `query: str` field. Store per-window state separately when each window edits a different document.

```blood
if req.kind == .Control {
    if req.name == "folder" {
        state.query = "Inbox"
        ui.control(req.window, "query", state.query)
    }
    if req.name == "query" { state.query = req.decode<str>()? }
    ui.emit(req.window, "filter", state.query)
    return capillary.empty()
}
```

`ui.control` updates the native value silently. Blood validates the entire effect batch. An unknown ID or invalid value rejects the batch. Native controls do not grant a page new commands. To support a page-initiated change, explicitly declare a command, validate its input in Blood and update the same state and controls.

```js
capillary.on("filter", text => {
  document.querySelector("output").textContent = text;
});
```

Subscribe before requesting initial state. Events are transient. Reapply stored preferences when a window opens and fetch current Blood state when a page reloads. Smoke scripts can call `capillaryTest.control(window, id, value)` and `capillaryTest.controlValue(window, id)`. Wait for the resulting state change before asserting on the renderer.
