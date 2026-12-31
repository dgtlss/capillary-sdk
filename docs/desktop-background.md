# Background work and desktop events

Keep app state in Blood when the last window closes, run periodic checks and let the user reopen the app. The timer lives in the running app. It stops at quit and never registers a service or changes sign-in settings.

## A check every five minutes

This example counts checks made while all windows are closed and displays the count on the next open. Use a fresh app with a local `web/index.html`. Put the following in `capillary.json`.

```json
{
  "name": "Inbox",
  "id": "dev.example.inbox",
  "version": "1.0.0",
  "desktop": {
    "background": { "intervalSeconds": 300 },
    "tray": { "title": "Inbox", "items": ["open"] }
  }
}
```

In `src/main.blood`, keep the app running with `quit_on_last_close: false`. The default is `true`, which stops the timer on last close.

```blood
namespace app

@derive(Copy, std.Json)
pub struct Tick { intervalSeconds: u64, windowsOpen: bool }

@derive(Copy)
pub struct State { checks: u64 = 0 }
pub fn start() -> State { State {} }

pub fn configure() -> capillary.App {
    capillary.App {
        windows: [capillary.Window { title: "Inbox" }]
        menu: [capillary.MenuItem { id: "open", label: "Open Inbox" }]
        quit_on_last_close: false
    }
}

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails { std.json.Bad } {
    if req.kind == .Activated && req.name == "background" {
        let tick = req.decode<Tick>()?
        if !tick.windowsOpen { state.checks += 1 }
    }
    if req.kind == .Menu && req.name == "open" { ui.open("main") }
    if req.kind == .Ready { ui.title(req.window, "Inbox · ${state.checks} background checks") }
    capillary.empty()
}
```

On [macOS](desktop-mac.md) and [Windows](desktop-windows.md), use the tray to show or quit the app. On Linux, launch the installed app again to present the existing GTK session and use **File → Quit** to exit. GTK needs a session bus and a unique application ID for this. Development builds run as independent instances. The Linux host has no tray or global shortcut support.

## Event contract

Each option is independent unless a prerequisite is listed. All events below use `.Activated` with an empty `req.window`. The host queues them after `.Started` on the same worker as other Blood requests. Renderer permissions stay unchanged.

| Setting inside `desktop` | `req.name` | JSON in `req.data` |
| --- | --- | --- |
| `"background": {"intervalSeconds": 300}` | `background` | `{"intervalSeconds":300,"windowsOpen":false}` |
| `"powerEvents": true` | `suspend` or `resume` | `null` |
| `"notifications": true, "notificationClicks": true` | `notification` | `null` |
| `"shortcuts": [{"menu":"refresh","key":"r","background":true}]` | `shortcut` | `"refresh"` |

- **Timer** accepts an integer from 1 to 86,400 seconds. The first tick follows one interval. An open window counts even when minimized. No window opens automatically for a tick. The host skips ticks while the previous tick is pending or the shared request budget is full. Timers can drift or pause during sleep. Keep handlers short and check actual elapsed time for deadlines.
- **Power** uses macOS workspace sleep and wake, Windows suspend and automatic resume, or the Linux system bus and logind's `PrepareForSleep`. Delivery is best effort. A suspend request may run after wake. Save important state as it changes.
- **Notification clicks** bring the app forward. The click event carries no message text or sender identity. Sending a notification from a page still requires the window's `.Notifications` grant. Use `await capillary.notifications.show("Inbox", "Sync complete")`. Linux uses GNotification and needs desktop notification support. Install a matching desktop entry for reliable routing. Windows uses the notification area and can receive clicks only while its icon exists.
- **Background shortcuts** require a declared menu ID on macOS and Windows. Decode the ID with `req.decode<str>()?`. The shortcut leaves windows alone. A regular menu selection still sends `.Menu`, as do shortcuts without the flag.

Treat desktop events as prompts to refresh app state. They do not authenticate a user or authorize privileged actions. Use `ui.open("main")` to request a window, update the page on `.Ready`, and use `ui.quit()` for an explicit shutdown.

## Verification

Run `python3 tests/desktop_background_test.py` for configuration checks. Set `CAPILLARY_TEST_BACKGROUND=1` in a desktop session to also build and launch a [disposable Blood app](../tests/desktop/background.blood). It closes its only window, handles a tick without a webview, opens the window again and writes its report during `.Quitting`. On Linux, run the test under `dbus-run-session -- xvfb-run -a` for a virtual display. Run `capillary smoke tests/desktop` to check the window notification permission without delivering real alerts.
