# Install the Capillary SDK

For a command-line install on macOS, Windows or Linux, see [Quick installation](installation.md).

The portable SDK contains the CLI, framework sources, native hosts, templates, examples, optional helpers and documentation. Keep the extracted folder together. You can move it between machines and rebuild on each target operating system.

Install Python 3.9+ to run the CLI and build the docs. To compile apps, install [Blood 0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26) and the [native build tools for your OS](cli.md#requirements). Windows users should follow the [x64 developer shell setup](windows.md#prepare-a-development-machine). The first Windows build may download verified dependencies.

Download the ZIP and its matching checksum from [GitHub Releases](https://github.com/dgtlss/capillary-sdk/releases/latest). Earlier development archives may have the same filename. Extract each SDK into a separate directory.

## Verify the download

Get `capillary-sdk-1.3.0.zip` and its SHA-256 digest from a trusted distributor. Before extracting or running anything, compare the full digest with the value from a trusted channel. A checksum delivered alongside the ZIP can detect accidental corruption. Anyone able to replace both files could also replace that checksum.

On macOS run the following command in the download directory.

```sh
shasum -a 256 capillary-sdk-1.3.0.zip
```

On Linux use `sha256sum capillary-sdk-1.3.0.zip`. On Windows use PowerShell.

```powershell
Get-FileHash .\capillary-sdk-1.3.0.zip -Algorithm SHA256
```

If you already have a trusted checkout of the same SDK version, you can also check the archive structure, launcher permissions, version and file integrity. Supply the expected digest or place `capillary-sdk-1.3.0.zip.sha256` next to the ZIP and omit the flag.

```sh
./capillary sdk verify capillary-sdk-1.3.0.zip --sha256 "$EXPECTED_SHA256"
```

## Run your first app

After verification, extract to a writable location. On macOS or Linux use the following commands.

```sh
unzip capillary-sdk-1.3.0.zip
cd capillary-sdk-1.3.0
./capillary --version
./capillary doctor
./capillary run templates/basic
```

On Windows extract the entire ZIP in Explorer. From its parent directory in the x64 Native Tools Command Prompt run these commands.

```bat
cd capillary-sdk-1.3.0
.\capillary.cmd --version
.\capillary.cmd doctor
.\capillary.cmd run templates\basic
```

Click the counter to test the native window and Blood state. To start your own project, run `./capillary new ../MyApp --id dev.example.myapp` followed by `./capillary dev ../MyApp`. On Windows replace `./capillary` with `.\capillary.cmd`. You can also [put the launcher on your PATH](cli.md).

Try [Ink](../examples/ink/README.md) for a two-window app, [Ledger](../examples/ledger/README.md) for native controls, or [Pace](../examples/pace/README.md) for a guided exercise.

## Build and search the docs

From the SDK root run the following command. Only Python is required.

```sh
./capillary docs build
```

Open `build/site/index.html` in a browser. You can copy or rename this one file. It contains every guide, example, image and the search tool. No server or network connection is required. Links to repository source files and third-party resources still need a connection.

Press **/** or **Ctrl+K** (Command-K on macOS), type a heading, command or phrase, then use the arrow keys and Enter. Try searching for `native Blood services`. Escape closes search. Viewers that block JavaScript show all guides in one continuous document. Use the viewer’s Find command there. If links leave the preview, open the file directly in a browser.

To host individual guide URLs such as `dataset.html` as well, copy the entire `build/site/` folder to a static web directory. Preserve the paths to `search.js` and the original images. Rebuild after editing the README, a guide or an example README. The build replaces the generated site directory.

## Package the source SDK

Maintainers need Git and a full SDK checkout. Review the Git index before packaging. Stage all intended changes, including new sources, docs, tests and assets. The packager reads the staged versions directly. Untracked files, unstaged edits, local caches, dependency directories and generated builds stay out of the archive.

```sh
git diff --cached --stat
./capillary sdk package
./capillary sdk verify build/sdk/capillary-sdk-1.3.0.zip
```

The default output directory is `build/sdk/`. Use `./capillary sdk package --output /path/to/destination` to choose another directory. The ZIP and adjacent SHA-256 file use the CLI version. Extract into a fresh directory and test the CLI and docs before distribution. These commands run locally and do not publish files.
