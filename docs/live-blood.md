# Live Blood updates

On macOS and Linux, `capillary create` enables live Blood updates for Counter, Tally and Pulse. Use `dev --live` to opt in from an existing project with compatible state. Existing windows, JavaScript variables, form fields, Blood state and published state stay in place.

```sh
capillary create Meter
cd Meter
capillary dev
```

Increase the counter a few times. In `src/main.blood`, change `state.count + step` to `state.count + step * 2`. Save, wait for compilation and click the plus button again. The counter should go up by two from its previous value.

## State requirements

Give `app.State` and its fields a `std.Json` implementation. For example, the counter uses this declaration.

```blood
@derive(Copy, std.Json)
pub struct State { count: i64 = 0 }
```

Use plain values. Opaque runtime handles, open files and pointers cannot be transferred safely, even if represented as integers. Use `capillary dev --no-live` for apps that hold these resources, or set `"live": false` in `capillary.dev.json`. Native, compute and task projects use restarts.

The JSON snapshot includes the configuration, app state and shared store with its versions. The complete encoded snapshot must fit in 4 MiB and round-trip byte for byte. An edit that changes the encoded fields, their order or their types may require a restart. Restart to apply a new initial state or to change windows, menus, commands or permissions in `configure()`.

## When an update takes effect

- Edits under `src` and local packages trigger a shared library build. The next request or lifecycle event after publication tries the latest version on the serial Blood worker. A handler already running finishes first. A successful swap does not call `start()` again or replay startup events.
- Compilation errors leave the previous build available. If loading, decoding or configuration checks fail, the same request continues on the previous session. Look for the terminal message reporting whether the session was preserved or the previous version kept. Save a corrected edit to retry.
- Web changes follow the usual [development reload rules](hot.md). Project manifest, icon and SDK changes still rebuild and restart the host. On Windows, `dev --live` announces a fallback to ordinary development restarts for Blood changes.
- Live mode runs trusted native code in the app process. It cannot recover from a native crash or undo side effects from a handler that ran after a successful swap.

## How the host switches versions

The CLI builds a private library per generation and checks the generated C declarations against the original host header. It publishes a generation identifier by atomic rename. The host resolves symbols locally and copies the snapshot through a bounded callback into host memory. The new library creates its own session only after checking the snapshot and configuration. Each library owns and releases its own session token. No Blood allocation or box token is handed to another runtime.

The host keeps old code mapped for Blood thread-exit callbacks. Long editing sessions can use more memory and temporary disk space. Quitting dev releases the process and removes its temporary generations. Ordinary builds, packaged apps and `dev --no-live` omit the live loader and snapshot exports.

To exercise the full workflow in a disposable app, run `python3 tests/live_blood.py` from the SDK root on macOS or Linux with a display.
