interface CapillarySceneGraph {
  /** Dense indices [0, count). Maximum 10,000 nodes. */
  count: number;
  /** Flat endpoint pairs [from, to, ...]. Maximum 50,000 links. */
  edges: readonly number[];
  /** Optional fixed top-left positions [x, y, ...]. Omit to arrange in Blood. */
  xy?: readonly number[];
  labels?: readonly string[];
  /** Per-node #rrggbb fills. */
  colors?: readonly string[];
}
type CapillarySceneBackend = "webgpu" | "webgl2" | "2d";
interface CapillarySceneOptions {
  /** First API to try. Auto starts with WebGPU, then WebGL2 and Canvas 2D. */
  backend?: "auto" | CapillarySceneBackend;
  /** Optional adapter hint. The webview chooses the native graphics API. */
  powerPreference?: "low-power" | "high-performance";
  dark?: boolean;
  /** Request GPU multisampling. Defaults to true below 20,000 edges. */
  antialias?: boolean;
  /** Called when the active renderer fails and the scene switches API. */
  onBackendChange?(backend: CapillarySceneBackend, reason: string): void;
  onSelect?(index: number | null): void;
  onActivate?(index: number): void;
}
interface CapillaryScene {
  /** Active drawing API. This does not identify a native driver or guarantee hardware acceleration. */
  readonly backend: CapillarySceneBackend;
  readonly fallbackReason: string | null;
  readonly workers: number;
  readonly layoutMs: number;
  readonly selected: number | null;
  readonly scale: number;
  /** Screen coordinates and pan deltas are CSS pixels relative to the surface. */
  hit(x: number, y: number): number | null;
  pan(dx: number, dy: number): void;
  zoom(factor: number, x?: number, y?: number): void;
  fit(): void;
  select(index: number | null, focus?: boolean): void;
  /** Redraw immediately. For benchmarks, await draw(true) to wait for GPU work. */
  draw(synchronize?: false): void;
  draw(synchronize: boolean): void | Promise<void>;
  dispose(): void;
}
interface CapillaryDesktop {
  readonly canvas?: {
    create(host: HTMLElement, graph: CapillarySceneGraph, options?: CapillarySceneOptions): Promise<CapillaryScene>;
  };
}
