# Capillary releases

## 1.5.0

- Check release inputs, compare changes in permissions and generate a CI policy with [Warden](warden.md). Track test evidence and expiry with [OWASP Advisor](advisor.md). Both work offline.
- Review findings, window access and plugin health in Studio's [Security Centre](security-centre.md). Window inspection requires explicit approval.
- Export a CycloneDX 1.6 source inventory and choose from [11 new security plugins](security.md). Learn how to integrate [browser sign-in and passkeys](security-auth.md).
- Opt individual web windows into [Touch ID or Windows Hello](user-presence.md) with `.UserPresence`. Existing projects retain their grants and app versions. Rebuild with the new SDK to use these APIs.

## 1.4.0

- Build interfaces with 94 [Capillary UI controls](ui.md) across nine collections. Add one control, a collection or individual SVG icons. Existing applications keep their own sources, versions and permissions.
- Try the [gallery](https://usecapillary.com/ui), export a theme, or use the optional runtime theme helper. The CLI accepts `--unstyled` for applications with their own CSS.
- Browse [component examples](ui-components.md) offline. The terminal is a line-based renderer. Native menu and system tray companions are experimental and rely on the application's Blood configuration.

## 1.3.1

Update to 1.3.1 if the live plugin directory returns HTTP 403 in the CLI or Studio. Public registry requests now identify the SDK and version. Existing projects, lockfiles, private registry settings and signing keys are unchanged.

## 1.3.0

- [Create an app](installation.md) with `capillary create my-app`. Run `capillary dev` inside it to prepare missing tools, rebuild the frontend and reload compatible edits. Windows restarts the process for Blood changes.
- Add [desktop components](ui.md) with `capillary ui add data-grid command-palette`. Explore the [interactive directory](https://usecapillary.com/ui), [guides](https://usecapillary.com/guides) and [showcase](https://usecapillary.com/showcase).
- Search the [signed live registry](plugin-registry.md) with `--registry live`. Review a plugin and its dependencies in [Studio](studio.md) before installation. The bundled catalog remains the offline default.
- Run [background tasks](tasks.md) with explicit window grants, bounded concurrency, cancellation and progress. Existing apps keep their current permissions.
- Plan [three-platform releases](deploy.md) with `capillary deploy`. Remote publishing requires your own builders, signing credentials and server.

## 1.2.0

- [Create plugins](plugin-authoring.md) in Blood, JavaScript or native C. Generate typed bridges and compile platform helpers without changing the SDK.
- [Search and install packages](plugin-manager.md), review permissions, commit a lockfile, restore exact sources, check for upgrades and audit installed code. Built-ins, local packages and the 1.1 registry remain available.
- Explore plugins in Studio or [search the public directory](https://usecapillary.com/plugins). Try [Word Count](plugin-build.md) in a desktop app. New Vite projects can import scoped plugin names directly.
- [Submit for review](plugin-registry.md) or host a signed catalog on your own infrastructure. Existing apps keep their grants. Applications using scoped plugins need SDK 1.2 or newer.

## 1.1.0

Install the new SDK alongside 1.0 and run `capillary doctor`. Rebuild your app with the new SDK. Existing projects keep their app versions and permissions.

- Start with [one-command installation](installation.md), the [interactive wizard](ecosystem.md), the [VS Code extension](developer-tools.md) or the [browser playground](https://usecapillary.com/playground).
- Explore [Contour](../examples/editor/README.md) and [Quarry](../examples/database/README.md) on macOS. Quarry requires Python from Xcode Command Line Tools at runtime. Try [Takebook](../examples/native/README.md) for cross-platform native controls in Blood. Browse [plugins and community templates](registry.md).
- [Assess an Electron or Tauri project](migrate.md), inspect its dependencies and review the migration plan before moving code.
- Profile an app in [Studio](studio.md) and [compare matched builds](performance-comparison.md). Energy readings are operating system estimates for the measured processes.
- Run [Capillary Cloud](server.md) on your own infrastructure. Connect [remote builds and signing](multibuild.md), manage channels and rollouts, and review opt-in diagnostics and metered usage. The included pricing model does not charge customers.

## 1.0.0

The first public SDK brings the full desktop framework to macOS, Windows and Linux. Start with the [installation guide](sdk.md) or try the [Ledger cashbook](../examples/ledger/README.md).

- Choose [native forms](plain.md), system webviews or [hybrid windows](hybrid.md). Declare each window’s permissions in Blood.
- Share [state](state.md) across windows. Run [parallel scans](dataset.md) in Blood and scroll large datasets with the [virtual grid](grid.md).
- Use [Studio](studio.md) for visual editing and debugging. Bring an existing frontend or [migrate from Electron](migrate.md).
- Package desktop apps, sign releases and deliver [automatic updates](updates.md) on macOS and Windows.

### Moving from a development build

Public SDK tags start at `v1.0.0`. Older development builds used independent milestone numbers. Use a fresh directory and verify the archive against the digest for the public release.

Rebuild the host and renderer together. Keep your app ID, signing identity and feed. Continue incrementing your app version from its last release. If you installed the development VS Code extension, uninstall that copy before installing the public VSIX.

## Version policy

The SDK uses semantic versioning for its documented CLI, project format, Blood API and renderer API. A patch fixes compatible bugs, a minor release adds compatible features, and a major release introduces breaking changes. Generated bindings, native ABI and build caches are internal. Rebuild with the supported Blood toolchain.

Maintainers run `./capillary sdk bump patch`, `./capillary sdk bump minor` or `./capillary sdk bump major` in the SDK checkout. Review and stage the version changes and release notes before [packaging](sdk.md#package-the-source-sdk). Use the printed SDK tag for the release. This command leaves Git tags, published files and application projects untouched. Use `capillary version` for an individual app.
