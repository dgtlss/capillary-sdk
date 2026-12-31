# macOS desktop integrations

Add only the features you need to the top-level `desktop` object in `capillary.json`. This example uses an existing system file type and a private URL scheme.

```json
{
  "name": "Notes",
  "id": "dev.example.notes",
  "version": "1.0.0",
  "desktop": {
    "documents": [
      { "extension": "txt", "name": "Text document", "type": "public.plain-text" }
    ],
    "schemes": ["example-notes"],
    "singleInstance": true,
    "drop": true,
    "contextMenu": ["inbox"],
    "tray": { "title": "Notes", "items": ["inbox"] },
    "shortcuts": [{ "menu": "inbox", "key": "i", "shift": true }],
    "loginItem": true,
    "notifications": true
  }
}
```

Declare each referenced menu ID in [Blood](blood.md). For example, this app keeps the menu bar item available when the last window closes. It counts incoming paths in trusted state and shows the count in the window title.

```blood
namespace app

@derive(Copy)
pub struct State { received: u64 = 0 }
pub fn start() -> State { State {} }

pub fn configure() -> capillary.App {
    capillary.App {
        windows: [capillary.Window { title: "Notes", permissions: [.Notifications] }]
        menu: [capillary.MenuItem { id: "inbox", label: "Show Inbox" }]
        quit_on_last_close: false
    }
}

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails { std.json.Bad } {
    if req.kind == .Menu && req.name == "inbox" {
        ui.open("main")
    } else if req.kind == .Activated {
        if req.name == "url" {
            let link = req.decode<str>()?
            if link == "example-notes://inbox" { ui.open("main") }
        } else if req.name == "files" || req.name == "drop" {
            let paths = req.decode<Vec<str>>()?
            state.received += paths.len()
            ui.open("main")
            ui.title("main", "Notes · ${state.received} received")
        }
    }
    capillary.empty()
}
```

## Documents and links

| Source | Blood request name | Window | Decoded value |
| --- | --- | --- | --- |
| Finder or Open With | `files` | `""` | `Vec<str>` of local paths with declared extensions |
| Registered scheme | `url` | `""` | `str` containing the full URL |
| File drop or File → Import Files… | `drop` | Receiving window ID | `Vec<str>` of local paths, including other extensions |

All three arrive as `.Activated`. The host queues launch events until after `.Started`. A page may still be loading. Keep state in Blood and send page updates on `.Ready` or let the page request them. Each JSON payload must fit in 1 MiB and shares the host's pending request budget.

Treat every path and URL as untrusted input. Validate the route, file type and file contents before acting. The host never navigates WebKit to these URLs or exposes the activation payload directly to JavaScript. A path does not grant a renderer filesystem access.

- Use lowercase extensions without a leading dot. Set `type` to an existing uniform type identifier. For an app-owned format, omit `type` to export a type based on the bundle ID and extension. macOS controls the default handler.
- **File → Quick Look** previews matching files from the most recent open or drop. The system supplies previews for supported formats. Declaring a new extension does not install a preview generator.
- With `singleInstance`, Launch Services routes regular opens to the running app. A per-user lock guards direct executable launches. Duplicate direct launches try to activate the existing process and exit. Use Finder or Launch Services to pass documents and links.

## Commands and permissions

- Context actions appear alongside WebKit's native commands and target the window that opened the menu. The menu bar item includes Show and Quit. Its commands and global shortcuts use the key or main window and reopen a launch window if none remain. All use `.Menu` with the original ID.
- Global shortcuts use Command–Option and a physical ANSI letter key, with optional Shift. The example uses Command–Option–Shift–I. A registration conflict logs a warning and leaves the ordinary menu item available.
- `loginItem` adds **Open at Login** to the application menu. Registration changes only when the user clicks it. macOS may require approval in System Settings. Use a signed app installed in Applications.
- Notifications require both `desktop.notifications` and the requesting window's `.Notifications` permission. The first request asks macOS for authorization. A successful request acknowledges submission. System settings control delivery.

```js
await capillary.invoke("cap.notifications.show", {
  title: "Notes", message: "Import complete", accept: "OK"
});
```

## Background events

Use [background work and desktop events](desktop-background.md) to schedule periodic Blood checks, receive sleep and wake events or handle notification clicks. Add `"background": true` to an individual shortcut to deliver its menu ID as a `shortcut` activation while keeping closed windows closed.

## Verification

From the SDK root, run `tools/check-core.sh` and then [tests/macos-desktop.sh](../tests/macos-desktop.sh). The native harness uses a private pasteboard and exercises the menu actions, activation filtering, startup queue, Quick Look data source, instance lock and notification gate. Smoke builds skip live status items, global shortcut registration, login changes and notifications.

For a manual check, build the example and install it in Applications. Open a text document with Notes, choose **File → Quick Look**, then try `open 'example-notes://inbox'` with the app already running. Close the last window and use **Show Inbox** from the menu bar item to bring it back.
