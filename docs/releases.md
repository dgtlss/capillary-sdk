# Capillary releases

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
