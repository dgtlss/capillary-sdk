# Author a Capillary plugin

Start with a small example that you can install in a disposable app. The commands below use the SDK checkout. With an installed CLI, use `capillary` in place of `./capillary`.

```sh
./capillary plugin new barcode-scanner
./capillary plugin check barcode-scanner
./capillary plugin test barcode-scanner
```

This creates `@local/barcode-scanner` in a new directory named `barcode-scanner`. The default hybrid example checks whether a number is even. Replace the example with your own functionality. For a shared plugin, choose a scope you control and set the source repository from the start.

```sh
./capillary plugin new @acme/parity packages/parity --type blood --repository https://github.com/acme/parity
./capillary plugin new @acme/format --type renderer
./capillary plugin new @acme/ping --type native
```

The optional second argument selects a new directory. Existing directories are left alone. You can omit the directory for `check`, `test` and `publish` when you run them from the plugin root.

## Choose the implementation

| Starter | Source | How an app uses it |
| --- | --- | --- |
| `blood` | `src/package.blood` and `src/main.blood` | Call the package from Blood, for example `acme_parity.even(42)`. The build adds the dependency to the staged app. |
| `renderer` | ES module in `renderer/index.js` and declarations in `renderer/index.d.ts` | Import from `./capillary-plugins/@acme/format/index.js` in a page module. |
| `native` | `native/macos/main.c` and `native/windows/main.c` | Run a bundled helper through `capillary.process.run` in a trusted window. |
| `hybrid` | Blood and a renderer that imports the generated command bridge | Declare each command in the app window and import the renderer module. |

You can combine any of the three entry points. The manifest determines which sources the build uses. Review every dependency before trusting it. Code in a renderer shares the window's authority. Native helpers run with the app's OS privileges.

## Describe the package

The hybrid example uses the following `plugin.json`. Review the generated repository URL and MIT license before sharing your plugin. Supply a license file as appropriate. Include a `README.md` with a working usage example, supported platforms, required settings, and the reason for each permission.

```json
{
  "schema": 1,
  "name": "@local/barcode-scanner",
  "version": "1.0.0",
  "title": "Barcode Scanner",
  "description": "Check whether an integer is even.",
  "license": "MIT",
  "repository": "https://github.com/local/barcode-scanner",
  "category": "Utilities",
  "platforms": ["macos", "windows", "linux"],
  "sdk": "^1.2.0",
  "permissions": [],
  "dependencies": {},
  "blood": "local_barcode_scanner",
  "renderer": "renderer/index.js",
  "commands": { "even": { "input": "i64", "output": "bool" } }
}
```

Both parts of a scoped name start with a lowercase letter and allow up to 40 lowercase letters, digits or hyphens each. Choose portable names that work on Windows. Versions use stable `X.Y.Z` numbers. SDK and dependency requirements allow exact versions, caret ranges and tilde ranges. For example, `"dependencies": {"@acme/parity": "^1.0.0"}` allows compatible 1.x releases. Keep the Blood package name and version consistent with the manifest.

Each command maps to a public function in the Blood namespace. Use one input and one result of type `bool`, `str`, `i64` or `f64`. Keep the full `namespace.method` within 64 characters. The example calls `pub fn even(value: i64) -> bool`. Its renderer validates JavaScript integers and imports `even` from `./bridge.js`. The SDK generates that file and `bridge.d.ts` when testing or building. Leave those filenames free.

Keep the plugin folder source-only. Include UTF-8 text, up to 128 files and 2 MiB total. Exclude binaries, credentials, package manager directories and symbolic links. The registry includes the source files and tests.

## Check and test

`plugin check` validates the package structure and manifest, then reports its size, declared permissions and SHA-256 digest. It runs no plugin code. Review source and behavior separately.

**Run `plugin test` only on trusted code.** The CLI runs the tests in a temporary copy with your user privileges. A temporary directory provides no security isolation. Checking, publishing and installing a plugin never run these tests.

- Blood tests in `tests/test.blood` share the plugin's namespace. The CLI copies the file to `src/plugin_test.blood` in the temporary workspace and runs Blood offline. Keep that filename free. The starter keeps tests outside the app's source package.
- Node.js runs `tests/test.mjs` as an ES module. In the hybrid test, a mock of `globalThis.capillary.invoke` checks the generated command name. The Blood suite tests the actual implementation.
- For a native plugin with a Node test, the SDK compiles the host's helper and passes its path through `process.env.CAPILLARY_PLUGIN_HELPER`. Test on each supported OS with the [SDK toolchain](installation.md). The starter checks both a successful request and invalid input.

The isolated author tests do not resolve other plugins or launch a webview. Exercise dependencies and window grants in an app too.

## Try the hybrid plugin locally

```sh
./capillary plugin publish barcode-scanner --registry local-registry
./capillary new Demo --template counter
./capillary add @local/barcode-scanner Demo --registry local-registry --dry-run
./capillary add @local/barcode-scanner Demo --registry local-registry --trust
```

Review the proposed sources before passing `--trust`. Installation records the dependency in `Demo/capillary.json` and locks the source digest in `Demo/capillary.lock`. Add the command to the existing trusted window in `Demo/src/main.blood`, preserving its other commands.

```blood
commands: ["read", "change", "reset", "local_barcode_scanner.even"]
```

In `Demo/web/index.html`, change `<script defer src="main.js"></script>` to `<script type="module" src="main.js"></script>`. Append the following to `Demo/web/main.js`.

```js
import { isEven } from "./capillary-plugins/@local/barcode-scanner/index.js";
console.log(await isEven(42)); // true
```

Run `./capillary check Demo` and `./capillary build Demo`. The build copies the renderer and generated bindings into the app's web output. To verify the result in a real webview, add this assertion at the beginning of `Demo/tests/smoke.js` and run `./capillary smoke Demo`.

```js
const parity = await import("./capillary-plugins/@local/barcode-scanner/index.js");
if (!(await parity.isEven(42)) || await parity.isEven(5)) throw new Error("Parity check failed");
```

See [Blood windows](blood.md) for command authorization and the [renderer guide](renderer.md) for page setup.

### Grant native helper access

The native starter supports macOS and Windows. For `@acme/ping`, the manifest declares `"permissions": ["Process"]` and a `native` map with one source path per supported platform. The helper name joins the scope and slug with an underscore. Windows adds the executable extension.

1. Add `"acme_ping"` to the app's `services.process` array in `capillary.json`.
2. Add `.Process` to the trusted window's permissions, for example `permissions: [.Process]`.
3. Rebuild, then call `await capillary.process.run("acme_ping", "ping")`. The sample returns `"pong"`.

The manifest lists permissions for review. Installation leaves app settings and window grants unchanged. The helper reads one JSON value from standard input through EOF and writes one JSON value to standard output. Validate the input and exit within five seconds. See [macOS services](services-mac.md) and [Windows services](services-windows.md) for the limits.

## Publish and sign in

For public review, run `./capillary plugin publish barcode-scanner`. This prints a GitHub issue URL. Open it to review the draft, add the source commit and test results, then submit it yourself. Generating the URL is offline. To sign in through the GitHub CLI, run `./capillary plugin login`.

For a local registry, use `--registry DIRECTORY` as above. The CLI writes `catalog.json`. Published versions are immutable. Bump the version before publishing changes. To sign a new version, add `--key /path/to/private-key` to the local publish command. Keep the key outside the plugin and registry. OpenSSH signs the package digest. Consumers can set `CAPILLARY_PLUGIN_SIGNERS` to an OpenSSH allowed signers file with the scoped plugin name as the principal.

For private HTTPS reads, run `./capillary plugin login https://registry.example.com/catalog.json` and enter a read-only token at the prompt. On macOS and Linux, an empty response removes a saved token. On Windows, set `CAPILLARY_PLUGIN_REGISTRY` to the exact URL and provide `CAPILLARY_PLUGIN_TOKEN` through your environment. Use the same URL with `--registry` and supply a trusted `--sha256` pin for the entire catalog file. The package digest printed by `plugin check` covers only one plugin.
