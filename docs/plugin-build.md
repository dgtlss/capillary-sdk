# Building apps with scoped plugins

The app build reads `capillary.json`, `capillary.lock` and the installed sources in `capillary_plugins/<scope>/<name>/`. It verifies the locked files, SDK version and platform locally. Restore missing sources with `./capillary install MyApp --locked --trust` after reviewing the lock and the code. Keep local edits in a separate plugin project. A modified installed file stops the build.

## Grant a command to one window

Try the bundled [Word Count plugin](../registry/community/capillary/word-count/1.0.0/README.md) from the SDK directory.

```sh
./capillary new Words
./capillary add @capillary/word-count Words --trust
```

In `Words/src/main.blood`, add the command to the existing list in the window that needs it. Keep the counter's own commands.

```blood
commands: ["read", "change", "reset", "capillary_word_count.count"]
```

Call the plugin from a module in the web root, for example a script loaded with `<script type="module" src="words.js"></script>`.

```js
import { countWords } from "./capillary-plugins/@capillary/word-count/index.js";
const words = await countWords("An open window");
console.log(words); // 3
```

```sh
./capillary inspect Words
./capillary types Words --window main
./capillary test Words
./capillary dev Words
```

The import is relative to the importing module. The build copies the plugin's `renderer/` tree into the **output** web root under `capillary-plugins/@scope/name/`. Keep this directory free in the source frontend. For a bundled frontend, preserve these imports as runtime URLs or use a separate module script that the bundler leaves intact.

Every script in a window can use its grants. A window without the command receives `forbidden`, including for a batch containing that command. The plugin manifest describes expected permissions. Adding a plugin leaves app services and window grants unchanged.

## Vite imports

New Capillary 1.2 Vite projects support scoped imports from direct dependencies. For example, after installing Word Count, use this in your UI source.

```js
import { countWords } from "@capillary/word-count";
console.log(await countWords("An open window"));
```

Run `npm run build` before `capillary build`. The [Vite plugin](../templates/capillary-vite.js) reads the local lock and leaves an external import for the verified runtime module. It works with Vite build and watch mode. Use `capillary dev` to run the desktop app. A standalone browser lacks the Capillary runtime. For older Vite projects, copy the adapter next to your Vite config, import `capillaryPlugins` from it and include `capillaryPlugins()` in the plugins array. For other bundlers, keep the relative import in a separate unbundled page module.

## Blood and TypeScript

The CLI adds plugin Blood packages to the staged workspace and app dependencies, including dependencies between plugins. The project's `src/package.blood` stays unchanged. App code can call `capillary_word_count.count(text)` directly. As with any trusted app code, a direct Blood call runs outside the renderer permission checks.

A plugin with `"blood": "counter_tools"` and the following `commands` field must implement `pub fn double(value: i64) -> i64` in that package.

```json
{
  "commands": {
    "double": { "input": "i64", "output": "i64" }
  }
}
```

The generated `bridge.js` exports `double(value)`, which calls `capillary.invoke("counter_tools.double", value)`. The adjacent `bridge.d.ts` declares `double(value: number): Promise<number>`. A plugin's own `renderer/index.js` can import from `"./bridge.js"`. The app's `types --window` output includes only granted commands.

| Blood type | TypeScript type |
| --- | --- |
| `str` | `string` |
| `bool` | `boolean` |
| `i64`, `f64` | `number` |

Use safe integers for `i64` across JavaScript and finite values for `f64`. The Blood compiler checks the function's signature. The generated handler decodes each input at runtime. A payload of the wrong type returns `invalid_argument`. Granted plugin invocations run before the app's `handle` function. Keep these names distinct from app handlers and scalar reads. Menu and lifecycle events still reach the app.

## Native helpers on macOS and Windows

The CLI compiles the current platform's `native/<platform>/main.c` and places the executable beside the app executable. The name for `@scope/slug` is `scope_slug`, with `.exe` added on Windows. The standard signing flow includes the helper. Avoid passing a second copy with `--helper`. Linux lacks the Process service.

For [System Info](../registry/community/capillary/system-info/1.0.0/README.md), install the plugin and explicitly allow its executable.

```sh
./capillary add @capillary/system-info Words --trust
./capillary add process Words --executable capillary_system-info
```

The second command adds `capillary_system-info` to `services.process`. Grant `permissions: [.Process]` in the trusted Blood window. Then call the helper from that window.

```js
const { logicalCores, memoryMiB } =
  await capillary.process.run("capillary_system-info", "about");
```

**A Process grant covers every allowlisted helper.** Each runs with the app's OS privileges. Validate input inside the helper. Read one JSON value from standard input through EOF and write one JSON value to standard output. See the [macOS](services-mac.md#bundled-helpers) and [Windows](services-windows.md#bundled-helpers) limits.

## Reloads and size reports

Web edits refresh the live web tree, including the plugin modules. Changes to the lock or installed plugin sources trigger a verified rebuild, even under `dev --live`. A failed rebuild keeps the previous app running.

`./capillary build Words` reports uncompressed file bytes for each installed plugin. Web bytes include generated bridges and declarations. Helper bytes measure the executable in the bundle, including any signature. Blood source bytes are reported separately. The linker shares and removes code across packages, so a Blood-only plugin can show zero separate bundled file bytes while still affecting the app executable. To measure the overall change, compare the final app sizes of equivalent builds with and without the plugin, using the same platform, profile and signing settings.
