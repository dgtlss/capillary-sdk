# Windows desktop integrations

Add the features you need under `desktop` in [your Windows project](windows.md). Omit the object to leave these integrations out of the host. Each ID in a context menu, tray menu or shortcut must match a Blood `MenuItem.id`. The build checks these references.

```json
{
  "name": "Paper",
  "id": "dev.example.paper",
  "version": "1.0.0",
  "desktop": {
    "documents": [{ "extension": "paper", "name": "Paper document" }],
    "schemes": ["paper-notes"],
    "singleInstance": true,
    "drop": true,
    "contextMenu": ["inspect"],
    "tray": { "title": "Paper", "items": ["inspect"] },
    "shortcuts": [{ "menu": "inspect", "key": "i", "shift": true }],
    "loginItem": true,
    "notifications": true
  }
}
```

This matching [Blood app](blood.md) keeps the tray running when the last window closes. Its Inspect command shows how many paths Blood has received.

```blood
namespace app

@derive(Copy)
pub struct State { count: u64 = 0 }
pub fn start() -> State { State {} }

pub fn configure() -> capillary.App {
    capillary.App {
        windows: [capillary.Window { title: "Paper", permissions: [.Notifications] }]
        menu: [capillary.MenuItem { id: "inspect", label: "Inspect" }]
        quit_on_last_close: false
    }
}

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails { std.json.Bad } {
    if req.kind == .Activated {
        if req.name == "files" || req.name == "drop" {
            let paths = req.decode<Vec<str>>()?
            state.count += paths.len()
        } else if req.name == "url" {
            let url = req.decode<str>()?
            if url == "paper-notes://open/42" { ui.title("main", "Paper · Note 42") }
        }
    } else if req.kind == .Menu && req.name == "inspect" {
        ui.open("main")
        ui.title("main", "Paper · ${state.count} paths")
    }
    capillary.empty()
}
```

## Opening documents and links

Install a [signed MSIX release](updates.md) to register the extensions and protocols with Windows. The user controls default apps. The optional `documents[].type` identifies a macOS type and has no effect on Windows. A portable ZIP registers nothing. For local testing you can pass absolute paths and links to the executable directly.

```powershell
& '.\Paper.exe' 'C:\Notes\First draft.paper'
& '.\Paper.exe' 'paper-notes://open/42'
```

With `singleInstance` enabled, another launch of the same executable in the same Windows session forwards the arguments and brings the running app forward. Development and release builds have separate instances. Startup activations follow `.Started` and may arrive before `.Ready`. Save any state needed by the renderer in Blood and send it when the target window is ready.

Blood receives `.Activated` with the following request fields.

| `req.name` | `req.window` | JSON in `req.data` |
| --- | --- | --- |
| `files` | Empty string | Array of absolute paths with declared extensions |
| `url` | Empty string | One URL string with a declared scheme |
| `drop` | Receiving window ID | Array of absolute paths from the Shell, independent of document associations |

Treat all three as **untrusted input**. Check the intended path, URL host and action before using them. A launch or drop does not read file contents, navigate WebView2 or grant the renderer filesystem access. Drops accept up to 4,096 filesystem entries, subject to the shared 1 MiB payload limit and pending request budget. Virtual files and text drags are unsupported.

## Native commands

Right-click in a page to open the configured Win32 context menu. Selecting an item sends its ID to Blood as `.Menu` on that window. The tray icon uses the app icon with `title` as its tooltip. Click to show the app, or right-click for **Show Window**, the declared commands and **Exit**. To keep the tray available after closing all windows, set `quit_on_last_close: false` in Blood.

Global shortcuts use **Ctrl+Alt** plus the letter, with **Shift** when requested. The example binds **Ctrl+Alt+Shift+I**. A shortcut already taken by another app logs a warning and leaves the regular menu item available. Tray commands and shortcuts target the active app window or the first open one. If none is open, they reopen the first initially visible window.

## Notifications and sign-in

Notifications require both `desktop.notifications` and the window's Blood `.Notifications` permission. Call `await capillary.notifications.show("Paper", "Saved")` from that window. Windows handles the request through its notification area. The system may suppress alerts. Success means the Shell accepted the request. Titles and messages longer than 63 and 255 UTF-16 code units respectively are shortened. Apps without a tray use a temporary notification icon for up to one minute.

`loginItem` adds a File menu option. Installed apps open **Startup Apps Settings** where the user can enable the initially disabled MSIX startup task. Portable builds offer **Start at Sign-in**, which toggles the current user's Run entry for the quoted executable path. Turn it off before moving or removing a portable app. Development and smoke builds omit the sign-in control. Smoke tests also suppress live notifications, tray icons, global shortcuts and forwarding to another process.

## Background events

Use [background work and desktop events](desktop-background.md) to schedule periodic Blood checks, receive sleep and wake events or handle notification clicks. Add `"background": true` to an individual shortcut to deliver its menu ID as a `shortcut` activation while keeping closed windows closed.

## Verification

Run `python -X utf8 tests/windows_desktop_test.py` in the Windows developer prompt. The test inspects the generated MSIX manifest, then builds a disposable app and checks initial file delivery and second-process URL forwarding. It leaves default apps and sign-in settings untouched.
