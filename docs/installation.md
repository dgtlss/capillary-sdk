# One-command SDK installation

These commands install the Capillary CLI, sources, templates and examples. You can create a project immediately. Install the [native tools for your platform](cli.md#requirements). On supported systems, `capillary dev` downloads and verifies Blood 0.0.26 if needed. For offline use, [install Blood](https://github.com/anomalyco/blood/releases/tag/v0.0.26) ahead of time and use `capillary dev --no-install`. Keep projects outside the SDK directory so they survive upgrades and removal.

## macOS with Homebrew

Run this in Terminal. Homebrew verifies the source ZIP and supplies Python.

```sh
brew install dgtlss/tap/capillary
```

Use `brew upgrade capillary` to update and `brew uninstall capillary` to remove it. The SDK is under `$(brew --prefix capillary)/libexec`. Building Mac apps requires Apple Silicon and macOS 15 or newer.

## Linux

Install Python 3.9+ and curl, then run this in a regular user shell.

```sh
curl -fsSL https://github.com/dgtlss/capillary-sdk/releases/download/v1.5.0/install.sh | sh
```

The script verifies the pinned SHA-256 before extracting the SDK into `~/.local/lib/capillary-sdk` and linking `~/.local/bin/capillary`. If needed, add `export PATH="$HOME/.local/bin:$PATH"` to your shell profile and open a new terminal. The installer leaves your shell files alone. This method also works on macOS.

Run the installer from a newer release to replace the managed SDK directory. To remove that directory and the launcher, run the following command.

```sh
curl -fsSL https://github.com/dgtlss/capillary-sdk/releases/download/v1.5.0/install.sh | sh -s -- --uninstall
```

For an offline install, save the release script and ZIP together and run `sh install.sh --archive capillary-sdk-1.5.0.zip`. Use `--prefix "$HOME/tools"` on both install and uninstall to choose a different location.

## Windows x64

Run this command in PowerShell as your regular user. It verifies the per-user setup executable and uses WinGet to install Python 3.13 if a suitable 64-bit Python is missing.

```powershell
irm https://github.com/dgtlss/capillary-sdk/releases/download/v1.5.0/install.ps1 | iex
```

Setup installs under `%LOCALAPPDATA%\Programs\CapillarySDK` and adds its `sdk` directory to the user PATH. Reopen existing terminals. Use [the Windows developer shell](windows.md#prepare-a-development-machine) for native builds. To remove the SDK or replace a direct installation, uninstall **Capillary SDK** in Windows Settings under **Apps**. Python stays installed.

### WinGet catalog

Check for the package with `winget show --id Dgtlss.Capillary -e --source winget`. The commands below require Microsoft to accept the manifests and publish the package in the community catalog. Use the PowerShell command above while the package is unavailable.

```powershell
winget install --id Dgtlss.Capillary -e --scope user --source winget
```

Use `winget upgrade --id Dgtlss.Capillary -e` or `winget uninstall --id Dgtlss.Capillary -e` once installed through the catalog.

## Verify the installation

```sh
capillary --version
capillary create my-app
cd my-app
capillary dev
```

Version 1.5.0 prints `Capillary 1.5.0`. Quit the app or press Control-C to stop the development session. Run `capillary doctor` to check the development tools separately.

Piping a script into your shell executes code from the release. To review it first, download the script from [GitHub Releases](https://github.com/dgtlss/capillary-sdk/releases/tag/v1.5.0) and inspect it locally. Compare its digest with a trusted copy of `SHA256SUMS`. Anyone who can replace both the script and checksum can change both. You can also [verify and extract the source ZIP yourself](sdk.md#verify-the-download).

## Build the installers for a release

Maintainers need Python 3.9+ and NSIS 3 with Unicode support. On macOS run `brew install makensis`. Stage all intended SDK sources and [package the release ZIP](sdk.md#package-the-source-sdk) before generating installers. Run the following from the SDK root.

```sh
./capillary sdk package
python3 tools/install_release.py
python3 tests/install_release_test.py
```

Use `--directory PATH` to point at a different SDK ZIP directory and `--makensis PATH` to select a compiler. The builder reads `VERSION`, validates the ZIP and adjacent SHA-256 file, compiles the Windows installer and embeds the resulting hashes in the release metadata. It replaces the generated `installers` subdirectory of the ZIP directory. It publishes nothing.

1. Upload the matching source ZIP, its `.zip.sha256` and every file in `build/sdk/installers/assets/` to the same SDK release tag. Keep the filenames intact. The setup executable is unsigned. Replacing any asset after hashing invalidates the corresponding checks.
2. Copy `build/sdk/installers/Formula/capillary.rb` to `Formula/capillary.rb` in `dgtlss/homebrew-tap`. Test with `brew test dgtlss/tap/capillary` after installation.
3. On Windows unpack `capillary-winget-1.5.0.zip` or use the generated `manifests` tree. Run `winget validate --manifest .\manifests\d\Dgtlss\Capillary\1.5.0`. On a test machine with local manifests enabled, run `winget install --manifest .\manifests\d\Dgtlss\Capillary\1.5.0 --scope user` and check the CLI and uninstall. Submit that version directory to [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs).
