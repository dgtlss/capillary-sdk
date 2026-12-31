# Windows x64

Capillary uses a Win32 host for the same Blood app and web assets used on macOS and Linux. Windows builds use the installed Microsoft Edge WebView2 Runtime. The Blood compiler for Windows is experimental. Build on Windows x64 with a desktop session. Cross-compilation from a Mac, native Windows ARM64 and 32-bit builds are outside the 1.0 support matrix.

## Run a packaged example

Download an example from a [Windows workflow run](#get-windows-examples-from-github) or [package one locally](#make-and-package-an-app). Extract the entire app ZIP to a local folder. Open `Ink\Ink.exe` to try the palette editor. Use **Ctrl+I** to open its contrast window, **Ctrl+R** to generate colours and **Ctrl+E** to export CSS. The [Ink walkthrough](../examples/ink/README.md) explains its grants and tests.

Users need a current [WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/#download) and the [Microsoft Visual C++ v14 Redistributable for x64](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist). Many PCs already have both. If Windows reports that `VCRUNTIME140.dll` is missing, install the x64 redistributable from Microsoft. Keep the executable, DLL and resources together. The app needs no Blood compiler, Python, Visual Studio or Node installation. The example ZIPs are unsigned. Only run applications from a source you trust.

## Prepare a development machine

1. Install 64-bit Python 3.9+ with the Python launcher or put `python.exe` on PATH.
2. Install [Visual Studio 2022 or Build Tools](https://visualstudio.microsoft.com/downloads/) with **Desktop development with C++**, MSVC x64 tools and a Windows 10 or 11 SDK.
3. Install [LLVM](https://github.com/llvm/llvm-project/releases) with Clang 16 or later and `lld-link.exe`. Add the LLVM `bin` directory to PATH.
4. Extract the [Blood 0.0.26 Windows x64 archive](https://github.com/anomalyco/blood/releases/download/v0.0.26/blood-0.0.26-windows-x86_64.zip). Keep the full distribution together. Add its `bin` folder to PATH. The CLI also searches `%LOCALAPPDATA%\Programs\Blood\bin` and accepts a `BLOOD` environment variable pointing to the executable.
5. Install or update WebView2 Evergreen and the x64 Visual C++ Redistributable. Open **x64 Native Tools Command Prompt for VS 2022**. Run the commands below from that prompt.

```bat
git clone https://github.com/dgtlss/capillary-sdk.git
cd capillary-sdk
set "BLOOD_CPU=x86-64"
set "PYTHONUTF8=1"
.\capillary.cmd doctor
.\capillary.cmd run templates\basic
```

The CPU setting matches the Windows CI build. The UTF-8 setting also applies to test subprocesses. The first doctor or build command downloads the WebView2 SDK 1.0.3537.50 from NuGet and the nlohmann/json 3.12.0 header from GitHub. The [dependency script](../tools/windows_deps.py) checks SHA-256 hashes before caching either download. Subsequent builds reuse these files and compiled host objects under `%LOCALAPPDATA%\Capillary\Cache`. Set `CAPILLARY_CACHE` to use another private directory. Keep this cache writable only by trusted users.

## Make and package an app

Use the same [CLI commands](cli.md#commands) as on macOS and Linux. From the SDK directory, replace `./capillary` in shell examples with `.\capillary.cmd`. The launcher also works in PowerShell with the x64 developer environment loaded.

```bat
.\capillary.cmd new ..\MyStudio --template ink --id dev.example.mystudio
.\capillary.cmd inspect ..\MyStudio
.\capillary.cmd dev ..\MyStudio
```

Edit `..\MyStudio\web\style.css` to see a reload with the existing Blood state. Edit `..\MyStudio\src\main.blood` to rebuild and restart. Press **F12** in development to inspect the page in DevTools. Quit the app with **Ctrl+Q** before continuing.

```bat
.\capillary.cmd test ..\MyStudio
.\capillary.cmd smoke ..\MyStudio --snapshot build\studio.png
.\capillary.cmd smoke ..\MyStudio --script ..\MyStudio\tests\dialogs.js
.\capillary.cmd package ..\MyStudio
```

Find `MyStudio-0.1.0-windows-x64.zip` under `..\MyStudio\.capillary\release\`. The version in the filename comes from the app manifest. The extracted layout is shown below.

```text
MyStudio/
  MyStudio.exe
  Capillary.dll
  resources/
    app.json
    bridge.js
    NOTICES.txt
    web/
```

Blood supplies the application code and framework core in `Capillary.dll`. The executable contains the Win32 host, the static WebView2 loader and any app icon generated from the manifest PNG. Keep the third-party notices with the app. Packaging produces a portable directory and ZIP. For distribution use `.\capillary.cmd release ..\MyStudio --sign THUMBPRINT` to [sign and timestamp the binaries](signing.md#automate-windows-releases). The release command checks the extracted ZIP and saves a SHA-256 receipt. You can save the thumbprint once on your signing PC and omit `--sign` on future releases. Supply your own installer and runtime provisioning.

## Platform details

- Use relative paths and hash routes. WebView2 serves packaged files under the intercepted origin `https://capillary.invalid/`. There is no HTTP server. Use `capillary.app.platform === "windows"` when a UI needs platform-specific instructions.
- Native menus use Control. **Ctrl+W** closes the current window. Keep the default quit-on-last-close behavior unless your Blood handler reopens a window or quits explicitly. Windows has no Dock action to reopen a windowless process.
- The store lives under `%LOCALAPPDATA%\<app-id>\Store`. WebView2 uses InPrivate controllers and a separate `WebView2` data folder alongside it. Choose a unique app id. Smoke builds use a temporary store and a test clipboard.
- Use a local drive for packaged assets, storage and text files. The file layer rejects UNC paths, junctions and other reparse points, alternate data streams and reserved device names. Copy cloud placeholders to an ordinary local folder before opening them.
- Close a running release before replacing it. Windows locks loaded executables and DLLs. Development builds alternate between two output directories so a bad edit can leave the previous app running.

## Verify the SDK

Run `py -3 -X utf8 tools\verify.py` in the developer prompt with Blood on PATH. Use `py -3 -X utf8 tools\benchmark.py` for [startup timings and package sizes](performance.md). The [Windows workflow](../.github/workflows/windows.yml) runs on a Windows Server 2022 x64 GitHub runner. Test signing, display scaling, accessibility and installation on your target Windows 10 or 11 machines before shipping.

## Get Windows examples from GitHub

From any development machine with access to the private repository, open **Actions → Windows → Run workflow**, select a trusted branch and run it. Once the workflow passes, download **capillary-windows-x64** from its Artifacts section. The download contains individual Counter, Pace and Ink ZIPs, two WebView2 snapshots and a benchmark report. Artifacts expire after seven days. The workflow also runs on pull requests. For a [test-signed Ink ZIP and verification report](signing.md#test-the-signed-ink-zip-on-windows), select the separate Ink signing test on a manual run.

For a separate project, build that project on a Windows runner using the same [toolchain setup](../.github/workflows/windows.yml). Replace the example paths with your project directory. Keep your app id stable between releases so upgrades find the existing store.
