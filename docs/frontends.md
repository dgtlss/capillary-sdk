# Using a front-end build

Choose React, Vue, Svelte, Solid or vanilla JavaScript with Vite when you create a project. Each UI calls the same `capillary` global in the desktop webview. Blood owns the count and broadcasts changes from the UI and the native menu. Project creation works offline.

## Generated projects

Run `capillary create --interactive` or provide the [project choices](ecosystem.md#start-a-project) as flags. The default Counter increments and decrements. Tally tracks progress to twelve and supports undo. Both include Blood tests, a webview smoke test and `capillary.d.ts`.

```sh
capillary create Score --framework solid --template tally
cd Score
capillary dev
```

Review the dependencies and Vite configuration before starting a project. For managed Vite starters, `dev` uses Node.js 22.12+ with npm on PATH, or downloads a private Node.js 24.24.0 toolchain and checks the archive’s pinned SHA-256. It runs `npm ci --ignore-scripts` on the first run and after changes to either npm manifest. Automatic installation requires SHA-512 integrity entries and registry.npmjs.org package URLs in the lockfile. To manage dependencies yourself, install them first and use `capillary dev --no-install`.

The same command watches `ui/`, Vite configuration, npm manifests and Blood code. A successful Vite build publishes local assets through the desktop host. Failed builds leave the last usable frontend running. Edits that only change the emitted stylesheet preserve the page. Changes to bundled JavaScript generally reload the page, so restore component state from Blood on mount. No browser server or second terminal is required.

| Framework flag | Counter source | Tally source |
| --- | --- | --- |
| `--framework react` | [ui/main.jsx](../templates/counter-ui/react/main.jsx) | [ui/main.jsx](../templates/react/ui/main.jsx) |
| `--framework vue` | [ui/Counter.vue](../templates/counter-ui/vue/Counter.vue) | [ui/Tally.vue](../templates/vue/ui/Tally.vue) |
| `--framework svelte` | [ui/Counter.svelte](../templates/counter-ui/svelte/Counter.svelte) | [ui/Tally.svelte](../templates/svelte/ui/Tally.svelte) |
| `--framework solid` | [ui/main.jsx](../templates/counter-ui/solid/main.jsx) | [ui/main.jsx](../templates/solid/ui/main.jsx) |
| `--framework vanilla` | [ui/main.js](../templates/basic/web/main.js) | [ui/main.js](../templates/vanilla/ui/main.js) |

**Vite replaces all of `web/` on every build.** Edit the components and stylesheet in `ui/`. Commit that folder, the Vite configuration, `capillary.dev.json` and both npm manifests. Generated projects ignore `web/` and `node_modules/`. Before packaging, run dev after the last edit or use `npm run build` with Node.js and npm installed. Test the compiled components with `capillary smoke --minimum --appearance dark`. Before the first build the starter includes an offline JavaScript preview. The packaged app needs no Node runtime.

For the manual workflow use `capillary new` instead of `create`, or start with `--no-vite` on dev. Run `npm ci --ignore-scripts`, then `npm run watch` in one terminal and `capillary dev --no-vite` in another. Vite writes local assets and Capillary reloads them in the desktop host. A standalone browser lacks the native bridge. For a project without a build step, select `--framework html` and edit `web/` directly.

## Vite example

To configure an existing toolchain by hand, start with `capillary new Notes --id dev.example.notes`. In the new project, set the manifest to the following.

```json
{
  "name": "Notes",
  "id": "dev.example.notes",
  "version": "0.1.0",
  "frontend": "dist"
}
```

Keep `src` for the Blood package. Put front-end sources in a separate folder such as `ui`. Create this `index.html` in the project root.

```html
<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8"><title>Notes</title></head>
  <body>
    <button disabled>Loading…</button>
    <script type="module" src="/ui/main.js"></script>
  </body>
</html>
```

Create `ui/main.js`. It uses the generated counter handler to prove the connection.

```js
import "./style.css";
const button = document.querySelector("button");
const display = count => { button.textContent = `Count ${count}`; };
capillary.on("changed", display);
button.addEventListener("click", () => capillary.invoke("change", 1));
capillary.invoke("read").then(count => {
  display(count);
  button.disabled = false;
});
```

Create `ui/style.css` with `body { font: 16px system-ui; }`. Replace the counter-specific `tests/smoke.js` with a test of this button.

```js
const button = document.querySelector("button");
for (let i = 0; i < 200 && button.disabled; i++) {
  await new Promise(resolve => setTimeout(resolve, 10));
}
if (button.textContent !== "Count 0") throw new Error("Initial read failed");
button.click();
if (await capillary.invoke("read") !== 1) throw new Error("Click did not reach Blood");
return { count: 1 };
```

With a Node version supported by Vite, run these commands from the project.

```sh
npm init -y
npm install -D vite
npx vite build
capillary smoke
capillary run
```

Ignore `node_modules/` and `dist/` in the app’s Git repository. Commit the package manifest and lockfile. For development use `npx vite build --watch` in one terminal and `capillary dev` in another. The desktop host reloads the built assets. Node is only used to build the UI. You can also point `frontend` at an existing app’s build output and skip the new files above.

## Browser boundaries

- The default entry page is `capillary://app/index.html` on macOS and Linux or `https://capillary.invalid/index.html` on Windows. Relative assets and root-relative URLs both resolve beneath the packaged directory. The starter’s `capillary.d.ts` supplies ambient types. Include that file in your TypeScript configuration. Define [typed commands and events](renderer.md#optional-typescript-contracts) for app-specific completion.
- Local ES modules, dynamic imports, CSS files and local fetches use the local asset handler. Vite 7.2.6 production output was exercised on macOS and Linux. Validate a new build tool’s output in your target webview.
- The local resource policy blocks inline scripts, inline style sheets, frames and remote network requests. Extract CSS at build time. Use hash routing for same-document navigation. Keep credentials and source maps containing private code out of the front-end bundle.
- An Electron project needs a port of its main process and preload handlers. [Port a counter command](electron.md#port-a-counter-command) using [declared Blood commands](blood.md) and [renderer calls](renderer.md).

## Small windows and large text

Window declarations use native logical units. Use CSS to respond to the space the webview actually provides. At 150% Linux text scaling, for example, a 520 × 340 webview can report 346 × 226 CSS pixels. Design primary actions to remain available at the minimum size. Keep an accessible name when collapsing a labeled toolbar action to an icon. [Ink](../examples/ink/web/style.css) moves copy actions below each hex field, and [Pace](../examples/pace/web/style.css) wraps its footer.

```sh
./capillary smoke examples/ink --minimum --appearance dark --snapshot build/narrow.png
# On Linux with Xvfb, repeat with larger text
GDK_DPI_SCALE=2 dbus-run-session -- xvfb-run -a ./capillary smoke examples/ink --minimum --snapshot build/scaled.png
```

In a smoke script, compare `await capillaryTest.size("main")` with `innerWidth` and `innerHeight`. Fractional scaling can round `scrollWidth` up and `innerWidth` down by one pixel. Check the bounding rectangles of important controls as well as the overall document width.
