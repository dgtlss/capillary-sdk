# Development milestone 5.0

Build with Blood 0.0.26. Start with [Torrent](../examples/torrent/README.md) to try virtual scrolling, local file import, search, sorting and editable cells.

```sh
./capillary run examples/torrent
./capillary run examples/pulse
./capillary run examples/dataset
```

See the [measured targets](performance.md) and [Electron and Tauri comparison](comparison-5.md), including setup, limits and raw samples.

## Upgrade from 4.1

Rebuild the host and web assets together. Regenerate project declarations using the CLI. Existing invoke and state APIs remain available. New modules, file imports and parallel queries are opt-in.

- [Signals](state.md) share frozen snapshots, apply versioned patches and support optimistic edits with rollback. Pulse shows two windows receiving the same publication.
- The [virtual grid](grid.md) pages records, recycles visible rows and supports keyboard movement, editing and resizable columns. See [Torrent](../examples/torrent/README.md) for CSV and SQLite limits.
- The [dataset engine](dataset.md) runs parallel masked scans in Blood. The [compute guide](compute.md) covers cancellation, priorities, CPU limits and estimated memory budgets.
- [Scenes](scene.md) can use WebGPU where the system webview exposes it. The browser and driver select the graphics backend. Test fallback paths on each target device.
- [Native forms](plain.md) gain choice, slider and progress controls. [Startup timings](startup.md) separate macOS phases. [Diagnostics](diagnostics.md) explains local support reports and crash metadata.

## Restore workspace preferences

Declare `"modules": ["application"]` in the manifest and grant the window `.Storage`. Import the helper from a local module script.

```js
import {checkpoint} from "./capillary-modules/application.js";
const workspace = checkpoint("workspace", 1, data => typeof data?.sidebar === "boolean");
const view = await workspace.restore() ?? {sidebar:true};
view.sidebar = false;
await workspace.save(view);
```

Each handle serializes operations and captures JSON at save time. Missing data, invalid shape and old schema versions restore as null. Handle storage failures separately. Call `await workspace.clear()` to reset. Save on changes so that quitting does not race a final write. Keep secrets and imported file contents out of workspace preferences.

The Blood configuration function is compiled into the executable. macOS defers unused integrations and overlaps initialization with desktop startup. The runtime still validates the configuration at launch.
