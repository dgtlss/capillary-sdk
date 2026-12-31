# Offline desktop installers

Run `capillary installer` on the target OS with a trusted project and its built web assets. The command builds a fresh release-mode app in temporary storage, writes one file to `.capillary/installers/` and prints its SHA-256 digest. Use `--output-dir PATH` for another destination. A failed build leaves a previous installer in place.

| Format | Build machine | Example output |
| --- | --- | --- |
| `nsis` | Windows x64 | `Ink-0.1.0-windows-x64-setup.exe` |
| `deb` | Linux arm64 or x86_64 | `dev.capillary.ink_0.1.0_arm64.deb` |
| `appimage` | Linux arm64 or x86_64 | `Ink-0.1.0-linux-aarch64.AppImage` |
| `universal` | Apple Silicon Mac | `Ink-0.1.0-macos-universal.dmg` |

Prepare the [SDK and platform tools](../README.md) in advance, including the pinned Blood compiler and any project dependencies. Run `capillary doctor` before going offline. End users need the platform webview and system libraries. Installers carry the app and local web assets and do not download a runtime.

Installer builds leave `.capillary/release/` and `.capillary/distribution/` alone. They ignore release signing defaults and don't create update feeds, notarize, or publish. Keep using [release](signing.md) for distribution receipts, notarization and automatic updates. Signing is opt-in and requests a network timestamp by default. Use `--no-timestamp` with `--sign` for isolated tests only.

## Windows x64

Install [NSIS 3.09 or later](https://nsis.sourceforge.io/) and the [Windows build dependencies](windows.md). Start a Visual Studio x64 developer PowerShell in the SDK root. Ensure the NSIS directory is on PATH.

```powershell
$env:PATH = "${env:ProgramFiles(x86)}\NSIS;$env:PATH"
Get-Command makensis
.\capillary.cmd installer examples\ink --format nsis
```

The setup prompts before installing in `%LOCALAPPDATA%\Programs\<app-id>`. It creates a Start menu shortcut and a per-user entry in Installed apps. Windows must have the WebView2 Evergreen Runtime. Close the app and uninstall through Settings before installing another version. The uninstaller deletes the packaged files, shortcut and registry entry. Remove any remaining files yourself before reinstalling. Both setup and the installed `Uninstall.exe` accept `/S` for unattended use.

The name `Uninstall` is reserved. Avoid dollar signs in packaged filenames because NSIS treats them as script syntax. Keep names short enough for Windows path limits.

For Authenticode, install Windows SDK Signing Tools and select a code-signing certificate by its 40-digit thumbprint. Use `--machine-store` for the LocalMachine store or `--timestamp-url URL` for an alternate RFC 3161 server.

```powershell
.\capillary.cmd installer examples\ink --format nsis --sign $thumbprint
Get-AuthenticodeSignature examples\ink\.capillary\installers\*.exe
```

The SDK signs and verifies the app EXE, Capillary DLL, embedded uninstaller and final setup EXE. The certificate and private key stay with the Windows provider. Unsigned builds don't invoke SignTool.

## Linux

Build on the oldest compatible distribution you intend to support. Both packages use the host's WebKitGTK 4.1 (2.40+), GTK 3, JSON-GLib and compatible glibc. Provide these libraries on offline machines. AppImage bundles the application, launcher, icon and desktop entry, and relies on the host for the webview stack.

### Debian package

Use `dpkg-deb` with `--root-owner-group` support. Provide the real package maintainer. Building and inspecting the package needs no root access.

```sh
./capillary installer examples/ink --format deb --maintainer 'Ada Example <ada@example.org>'
dpkg-deb --info examples/ink/.capillary/installers/*.deb
dpkg-deb --contents examples/ink/.capillary/installers/*.deb
```

The package name is the lowercased app ID. The launcher in `/usr/bin` uses the original ID and points to the executable in `/usr/lib/<app-id>/`. A desktop entry and icon are installed under `/usr/share/`. Use your distribution's package manager to install and remove it. Preload dependencies or provide a local repository for offline installation.

### AppImage

Prepare `mksquashfs` and `unsquashfs` from squashfs-tools with offset support, plus an official [type 2 runtime](https://github.com/AppImage/type2-runtime/releases) matching `uname -m`. Obtain the standalone `runtime-x86_64` or `runtime-aarch64` in advance. Verify its provenance and checksum before use and retain its license notices when distributing. The CLI checks the ELF architecture, AppImage marker and file boundaries. These checks cannot authenticate executable code.

```sh
./capillary installer examples/ink --format appimage --runtime "/opt/appimage/runtime-$(uname -m)"
examples/ink/.capillary/installers/*.AppImage --appimage-extract-and-run --capillary-describe
```

Keep the executable bit when copying the image, or restore it with `chmod +x`. Run the file directly on hosts with FUSE. Use `--appimage-extract-and-run` with a current runtime where FUSE is unavailable. Delete the image to remove it. Both Linux package builders extract their output in private staging and compare payload hashes before publishing the file.

## Universal macOS disk image

Use an Apple Silicon Mac with macOS 15+, Xcode command line tools and [dmgbuild](signing.md). Install Rosetta in advance if you want to run the optional Intel check.

```sh
./capillary installer examples/ink --format universal --verify-intel
hdiutil verify examples/ink/.capillary/installers/*.dmg
```

Open the disk image and drag the app to Applications. Both host and Blood bridge contain arm64 and x86_64 slices. [Blood 0.0.26](https://github.com/anomalyco/blood/blob/v0.0.26/docs/targets.md) supports cross-compiling the Intel slice as a C dynamic library. Capillary builds both slices from the same staged bridge, combines them in `Contents/Frameworks/libCapillary.dylib` and links the dual-architecture host against that library. Regular Mac builds keep their static bridge.

Capillary checks architectures, signs the library and app inside out, verifies both signatures, and compares the arm64 declarations with the normal build. `--verify-intel` also runs the Intel executable through Rosetta and checks the same declarations. Test on an Intel Mac before promising hardware support. The disk image is verified and mounted read-only for a final signature and Applications shortcut check.

The default app uses ad hoc signing and the disk image is unsigned. For certificate signing add `--sign "Developer ID Application: …"` and optionally `--keychain PATH`. This command does not submit to Apple. Plan for notarization and Gatekeeper testing before public distribution.

## Verification

Run `python3 tests/installers_test.py -v` from the SDK root for the portable checks. The suite also compiles an NSIS fixture when `makensis` is available, extracts it with 7-Zip when present, and builds and runs an extracted Debian package with the Linux SDK on PATH. For additional integration checks use the command for your test machine.

```sh
CAPILLARY_APPIMAGE_RUNTIME="/opt/appimage/runtime-$(uname -m)" python3 tests/installers_test.py -v
CAPILLARY_TEST_UNIVERSAL=1 python3 tests/installers_test.py -v
```

The [Windows workflow](../.github/workflows/windows.yml) runs the following on a disposable GitHub-hosted Windows 2022 VM after preparing Blood and WebView2. The [signing harness](../tests/windows_signing.ps1) passes the temporary certificate thumbprint through `CAPILLARY_INSTALLER_TEST_CERT`. The test installs a uniquely named package, verifies all four signatures, checks the registry, shortcut and native declarations, then uninstalls. The harness removes the test certificate. Never use production credentials for this test.

```bat
call "%ProgramFiles%\Microsoft Visual Studio\2022\Enterprise\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
choco install nsis -y --no-progress || exit /b 1
powershell.exe -NoProfile -NonInteractive -File tests\windows_signing.ps1 || exit /b 1
```
