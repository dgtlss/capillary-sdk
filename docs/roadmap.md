# Development milestone 1.0 release checklist

The milestones below describe work included together in the 1.0 SDK. They are not separate package tags.

| Milestone | Scope | Acceptance checks |
| --- | --- | --- |
| 0.4 | Signed update channels, notes, staged publishing, recovery and coordinated builds | Receipt, feed, provider, signing and upgrade tests |
| 0.5 | Documents, links, single instance, file drops and desktop controls | Native activation tests and menu validation |
| 0.6 | Window permissions, local data, helpers and HTTPS | Native service probes, denial tests and Notes smoke test |
| 0.7 | Plugins, typed bridge, templates, editor support and inspector | Generate declarations and check release isolation |
| 0.8 | Crash summaries and performance budgets | Redaction tests, local profiles and failure cases |
| 0.9 | Studio and existing project compatibility | Studio workflow and legacy app smoke tests |
| 1.0 | Documented stable surface and release artifacts | Run the full verification suite on macOS and Windows |

Run `python3 tools/verify.py` in a clean SDK checkout. The Windows workflow also tests Authenticode with a disposable identity. The optional macOS signing test uses a disposable keychain. Distribution to a real audience requires your own signing identities, upload destinations and protected runners.

## Supported surface

Capillary 1.x preserves the documented project keys, Blood app entry points and UI methods, renderer method signatures, and user-facing CLI options. Optional additions can introduce new grants and event kinds. Use a fallback in exhaustive event handlers. Treat generated native headers, IPC packet encoding, staging directories, Studio session files, inspector internals and the release worker as implementation details. Build the entire app with one SDK checkout and its pinned Blood compiler. Blood 0.0.26 has an experimental ABI.

| Feature | macOS 15+ arm64 | Windows x64 | Linux GTK 3 |
| --- | --- | --- | --- |
| Blood host, local pages, dialogs, store, settings, dev tools and Studio | Yes | Yes | Yes |
| [Desktop controls](desktop-mac.md) and [activation](desktop-windows.md) | AppKit | Win32, MSIX for registration | Core menus and windows |
| SQLite, scoped files, credentials, helpers and HTTPS | Yes | Yes | Unavailable |
| Signed distribution and [automatic updates](updates.md) | Developer ID and Sparkle | Authenticode and App Installer | Manual archives |
| [Remote build coordination](multibuild.md) | Yes | Yes | Yes |

Quick Look is specific to macOS. Linux projects can use Counter, Pace and Ink. The Notes template needs the SQLite service. Studio runs through the SDK launcher on a development machine. A packaged end-user app has no Python runtime dependency.

## Upgrade from 0.3

1. Pin the checkout to `v1.0.0`, run `capillary doctor` and keep the existing application ID and update URL. No new service or upload is enabled automatically.
2. Review handlers matching every request kind for the new `.Activated` case. The [Blood guide](blood.md) describes its payloads. New application privileges require deliberate grants.
3. If you copied the renderer declarations, refresh them from [capillary.d.ts](../renderer/capillary.d.ts). Keep custom declarations separate. Try [capillary types](developer-tools.md) for generated command and event types.
4. Run `capillary inspect`, `capillary test`, `capillary smoke` and `capillary package` on each target. Validate stored data with a copy before shipping.
5. Rebuild signed releases before using the new publisher. Legacy receipts lack the application identity and channel fields. Keep previous downloads available and retain the original signing and update keys.

## Release checks

- Run the SDK suite, including extracted archives, Studio, grant denials and the template smoke tests. Put Node and TypeScript on PATH for standalone JS and declaration checks.
- Run `./tests/macos-signing.sh --updates` for a disposable two-version delta, signed loopback feed and tamper checks. Run both the full [Windows workflow](windows.md) and its Ink signing option for an actual local MSIX upgrade.
- Test [publishing](publishing.md) first in a local directory. Remote provider tests use fixtures. Before production, verify your hosted files, policies, runner protections, platform permissions and update experience on representative machines.
