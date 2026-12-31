# Writing an app in Blood

The [counter](../templates/basic/src/main.blood) is the smallest complete application. Define the following in namespace `app` and declare the `capillary` dependency in [package.blood](../templates/basic/src/package.blood).

- `configure() -> capillary.App` returns the declarations for all windows and menus.
- `start() -> State` creates one application state. It must be storable and portable across worker threads. Owned strings, vectors and simple structs work well.
- `handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails { std.json.Bad }` handles one message at a time.

Keep `fails { std.json.Bad }` on the handler even when a command takes no arguments. The bridge catches decoding failures and converts them to structured errors. With Blood 0.0.26, removing the clause in response to an `unused_fails` lint suggestion can cause a type error at `app.handle` in the bridge.

The first two code blocks form a complete example of the Blood side of a note editor. To check them, create a project with `capillary new Notes --id dev.example.notes`. Replace `Notes/src/main.blood` with `namespace app` followed by the two blocks. Run `capillary check Notes` to validate the code. The generated counter UI still needs its own replacement before you run this app.

## Declare only what the page needs

```blood
pub fn configure() -> capillary.App {
    capillary.App {
        windows: [capillary.Window {
            title: "Notes"
            commands: ["note.update"]
            permissions: [.ClipboardWrite, .SaveText]
        }]
    }
}
```

The first window defaults to id `main` and page `index.html`. Assign distinct ids when declaring several windows. Pages are relative HTML paths beneath the packaged web directory. Window dimensions specify the webview area in native logical units, excluding the title and menu bars. Display scaling can change the number of CSS pixels available. Defaults are 900 × 600 with a 320 × 240 minimum. Set `resizable: false` for fixed dimensions. Use `visible: false` for a secondary window opened later with `ui.open("id")`. At least one window must initially be visible.

Commands are exact, case-sensitive strings. The `cap.` prefix belongs to the runtime. No window inherits another window’s grants. A command id starts with an ASCII letter and uses up to 64 letters, digits, dots, underscores and hyphens. Window, menu, event and storage ids follow the same character rules.

Run `capillary inspect` in the app directory to review the actual declarations. Duplicate commands or permissions in one window are rejected, as are duplicate window ids. Use `capillary inspect --json` to check window permissions in a test.

## Decode input and respond

```blood
@derive(std.Json)
pub struct Edit { text: str }

pub struct State { text: str = "" }
pub fn start() -> State { State {} }

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails { std.json.Bad } {
    if req.kind != .Invoke { return capillary.empty() }
    if req.name != "note.update" { return capillary.unknown() }
    let edit = req.decode<Edit>()?
    if edit.text.len() > 50000 { return capillary.error("too_long", "Keep this note under 50 KB.") }
    state.text = move edit.text
    ui.broadcast("note.changed", state.text)
    capillary.ok(state.text.len())
}
```

A failed decode becomes an `invalid_argument` reply. `ok(value)` encodes any `std.Json` value. `empty()` encodes JSON null. Use `error(code, message)` for domain errors. Return a useful message the UI can show without leaking private details. Strings use UTF-8 byte lengths.

## Handle native events

| Request kind | Meaning |
| --- | --- |
| `.Started`, `.Quitting` | Once per application. Window and name are empty. |
| `.Activated` | When enabled on [macOS](desktop-mac.md) or [Windows](desktop-windows.md), `files` and `drop` carry an array of paths and `url` carries a string. Only a drop identifies a receiving window. Validate all input. |
| `.Control` | A [native control](hybrid.md) on `req.window` sent `req.name`. Read its value with `req.decode<str>()?` and update another field silently with `ui.control(window, id, value)`. |
| `.Ready` | The window finished loading its document. May repeat on reload. |
| `.Focused`, `.Blurred`, `.Closed` | The named window changed state. |
| `.Menu` | A menu action. `req.name` is the declared item id and `req.window` the target. |
| `.Invoke` | A renderer call. `req.name` is the command and `req.data` its JSON text. |

A `capillary.MenuItem` has `id`, `label`, `menu` (default File), `key` (optional lowercase letter) and `shift` (default false). Shortcuts use the platform command modifier. Give every shortcut a unique combination. The framework reserves Q, W, H, M, A, C, V, X, Z and Shift-Z for standard window and editing commands.

## Send actions to the desktop

`ui.emit(window, event, value)` targets one webview. An empty or undeclared id rejects the batch, including when `req.window` is empty during startup. `ui.broadcast(event, value)` reaches all open webviews. `ui.open(id)` creates or focuses a declared window, `ui.title(id, title)` changes its title, `ui.close(id)` closes it and `ui.quit()` asks the host to terminate. Return a successful reply to commit the ordered actions. Failure drops the actions. Blood state changes are immediate, so validate all input before mutating state.

Requests have a 1 MiB JSON budget. A reply and its encoded actions share a 4 MiB budget. At most 128 actions may be returned per handler. Use small, incremental updates for responsive interfaces.

## Native Blood services

The trusted command handler runs on a serial worker and can declare standard Blood services in its `needs` clause. The bridge provides `std.sys.Host` at the command boundary. To try the monotonic clock with the example above, replace `note.update` with `clock.read` in the window's command list and replace the entire `handle` function with this one.

```blood
pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply
    needs { std.sys.Clock } fails { std.json.Bad } {
    if req.kind != .Invoke { return capillary.empty() }
    if req.name != "clock.read" { return capillary.unknown() }
    let unit = req.decode<str>()?
    match unit {
        "ms" => capillary.ok(std.sys.Clock.now() / 1000000)
        "s" => capillary.ok(std.sys.Clock.now() / 1000000000)
        _ => capillary.invalid()
    }
}
```

Call `await capillary.invoke("clock.read", "ms")` twice and subtract the results to measure elapsed milliseconds. The clock's origin is arbitrary. Provide a deterministic service in your Blood tests, for example `provide { std.sys.Clock.Fixed } { ... }`. Keep `configure` and `start` free of I/O. They run when the CLI validates your package as well as at application launch. Use the `.Started` event for runtime initialization.

A renderer grant permits the entire implementation of that command. Keep privileged operations narrow. A handler that reads files should choose or validate the path itself. Avoid accepting arbitrary paths, executable names or shell commands from a page. Treat all received JSON as untrusted even for local content.

## Session publications

Use [shared state](state.md) to publish durable-in-session JSON values from handlers with `ui.publish`. Declare renderer reads with `Window.states` and bind native control values with `Control.state`. See [Pulse](../examples/pulse/src/main.blood) for a two-window implementation. For [live development](live-blood.md), derive `std.Json` on the app state and all its members.
