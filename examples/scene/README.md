# Scene Atlas

Run `capillary dev examples/scene` from the SDK root. Explore 10,000 nodes joined by 50,000 links. Use the number field to jump to a node, click a neighbour to see its connections, and press zero on the focused canvas to fit the scene.

The footer reports the active renderer and any fallback reason. Scene tries WebGPU first in secure contexts, then WebGL2 and Canvas 2D. The webview chooses the native graphics API. The [scene guide](../../docs/scene.md) covers platform support, the Blood layout, spatial index, renderer options and performance tests.
