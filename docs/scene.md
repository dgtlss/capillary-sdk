# Large graphs with Scene

[Scene Atlas](../examples/scene/web/atlas.js) draws a generated 10,000-node, 50,000-link network in a desktop webview. Run it with `./capillary run examples/scene`. Drag to pan, scroll to zoom around the pointer and click to select a node. Enter a node number and choose **Locate** to see its connections. The focused canvas also accepts arrow keys, +, −, 0 to fit, and Enter to activate a selected node.

## Enable the engine

1. Add `"engines": ["scene"]` to the app manifest and `Dep { name: "scene" }` to the app package dependencies.
2. Allow `"scene.layout"` in the window's commands. The CLI supplies Blood's task pool to the bridge for scene apps.
3. Give the handler access to `std.tasks.Tasks` and return the geometry for a validated graph. See the [example handler](../examples/scene/src/main.blood).

```blood
pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply
    needs { std.tasks.Tasks } fails { std.json.Bad } {
    if req.kind != .Invoke { return capillary.empty() }
    if req.name != "scene.layout" { return capillary.unknown() }
    let .Some(geometry) = scene.layout(req.decode<scene.Graph>()?) else { return capillary.invalid() }
    capillary.ok(geometry)
}
```

Give the host element a width and height. In a renderer script, create a surface and retain its handle for the lifetime of the view.

```js
async function showMap(host) {
  const graph = {
    count: 3,
    edges: [0, 1, 1, 2],
    labels: ["Customers", "Orders", "Invoices"],
    colors: ["#3867cf", "#087e73", "#7651cf"],
  };
  const view = await capillary.canvas.create(host, graph, {
    onSelect(i) {
      host.title = i === null ? "" : graph.labels[i];
    },
    onActivate(i) { view.select(i, true); },
  });
  return view;
}
```

Call `view.dispose()` when closing the view or replacing its graph. This disconnects resize observation, removes event handlers and releases GPU resources. The [ambient declarations](../renderer/scene.d.ts) describe the full API. Apps without the scene engine have no `capillary.canvas` property.

## Data and drawing

- Nodes have zero-based dense indices. Each consecutive pair in `edges` links two indices. Resolve application IDs to indices once when building the graph. Only numeric geometry crosses the bridge. Labels and six-digit hex colours stay in the renderer.
- The [Blood package](../engine/scene/scene.blood) accepts up to 10,000 nodes and 50,000 links. Optional `xy` supplies integer top-left positions in the range −1,000,000 to 1,000,000. Each box measures 168 × 48 world units. Omitting positions packs connected components in breadth-first order and scores nodes in parallel over four passes to bring neighbours closer together within each row.
- Blood builds a spatial hash of the node origins. `Geometry.hit` and the renderer inspect four candidate cells and resolve overlaps in paint order. `view.hit(x, y)` uses CSS pixels relative to the host. Camera changes and hit tests run locally without calling Blood again.
- WebGPU and WebGL2 keep link and box buffers on the device across camera changes. Each redraw submits one line batch and one instanced strip for all boxes. WebGPU updates a 32-byte camera uniform and uses WGSL shaders. Canvas 2D adds labels when a node is at least 85 CSS pixels wide and highlights incident links.
- `view.select(index, true)` focuses a node by index, `view.select(null)` clears selection, and `view.fit()` restores the overview. A searchable list next to the canvas lets keyboard users locate and activate individual nodes even at low zoom.

## Choosing a renderer

Scene Atlas shows the active API in its footer. The default `backend: "auto"` and explicit `"webgpu"` try WebGPU, WebGL2 and Canvas 2D in that order. Use `"webgl2"` to start at WebGL2 or `"2d"` to skip both GPU APIs. All three paths require a Canvas 2D context for the overlay.

```js
const view = await capillary.canvas.create(host, graph, {
  powerPreference: "high-performance",
  onBackendChange(backend, reason) {
    console.info(backend, reason);
  },
});
console.info(view.backend, view.fallbackReason);
```

- `view.backend` reports `"webgpu"`, `"webgl2"` or `"2d"`. The optional WebGPU `powerPreference` hint accepts `"low-power"` or `"high-performance"`. By default the webview chooses an adapter without a power hint.
- `view.fallbackReason` is null when the first choice worked. Otherwise it describes the failed attempts. The callback reports later changes such as a lost WebGPU device or WebGL context. The replacement canvas keeps the same layout, camera, selection and event handlers. Create a new view to retry a higher backend.
- GPU initialization is asynchronous. Scene checks for a secure context, requests an adapter and device, configures the canvas and builds the pipelines. It skips adapters explicitly marked as fallback. A failed device request, shader compilation or canvas configuration moves to WebGL2 on a fresh canvas. Unavailable or lost WebGL2 falls back to drawing the entire graph in Canvas 2D.

### Platform limits

The system webview selects the native graphics API. WebGPU implementations can use Metal on macOS, Direct3D 12 (DirectX) on Windows or Vulkan on supported Linux systems. Availability depends on the webview build, driver and device policy. Neither WebGPU nor WebGL2 reliably exposes the native API or guarantees hardware execution. Capillary does not infer it from the OS, user agent or adapter name. Native API names are invalid values for `backend`.

WebGPU requires a secure context. Windows uses a local HTTPS origin in WebView2. On macOS and Linux, check `globalThis.isSecureContext` and `navigator.gpu` inside the window because support for the local `capillary:` scheme varies. Even a secure context may have no usable adapter. The renderer respects the webview's security checks and keeps app assets on the existing local origin. It does not start a server or change browser flags.

## Reproduce the benchmark

```sh
node --test tests/scene.test.mjs
./capillary test examples/scene
./capillary smoke examples/scene --script tests/scene.js --timeout 60
./capillary smoke examples/scene --script tests/scene-benchmark.js --timeout 60 --repeat 3 --report build/scene.json
```

The [selection tests](../tests/scene.test.mjs) cover insecure contexts, missing and fallback adapters, explicit preferences and failed device setup. The [interaction test](../tests/scene.js) checks rendered node and link pixels, WebGL context loss, forced 2D, keyboard navigation, overlapping nodes, cleanup and invalid requests. When the WebGPU canvas exposes its device through `getConfiguration()`, the test destroys it to verify live recovery. Check the reported `backend` and `deviceLoss` fields to see which paths ran. The [benchmark](../tests/scene-benchmark.js) builds the full graph, warms the surface, pans and zooms through 60 redraws, checks three distant selections and times 10,000 indexed queries. The native package test separately checks every box in a 10,000-node graph.

The renderer requests multisampling (4× on WebGPU) for graphs with fewer than 20,000 edges. Large graphs use single-sample lines by default. Fine diagonal lines can look more jagged. Pass `{antialias: true}` for smoother edges at extra GPU cost. In three earlier WebGL2 runs with multisampling enabled the synchronized draw time was 19.83–21.47 ms.

[Three earlier WebGL2 runs](../benchmarks/results/macos-arm64-scene-4.json) on an Apple M5 with macOS 27.3, WKWebView, WebGL2 and 10 task slots produced these results. The slower initial layout is included.

| Measurement | Run 1 | Run 2 | Run 3 |
| --- | ---: | ---: | ---: |
| Layout round trip including JSON and the index | 67 ms | 7 ms | 6 ms |
| Mean time per synchronized draw | 4.28 ms | 4.45 ms | 4.10 ms |
| 10,000 successful indexed queries | 2 ms | 2 ms | 1 ms |

The draw loop uses `await view.draw(true)` to wait for `GPUQueue.onSubmittedWorkDone()` on WebGPU or `gl.finish()` on WebGL2. The benchmark rejects a backend change during measurement. Times exclude display presentation. The 2D fallback measures Canvas command submission and can defer rasterization. Compare results on the same backend, device and viewport. The worker count reports available pool width.
