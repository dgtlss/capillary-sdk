((metadata) => {
  "use strict";

  // The webview selects the native API. Neither GPUAdapterInfo nor the OS
  // reliably identifies the backend or proves hardware acceleration.
  class WebGPUUnavailable extends Error {}
  async function webgpu(canvas, points, boxes, width, height, dark, antialias, powerPreference) {
    if (!globalThis.isSecureContext) throw new WebGPUUnavailable("WebGPU requires a secure context");
    const gpu = globalThis.navigator?.gpu;
    if (!gpu) throw new WebGPUUnavailable("WebGPU unavailable");
    const adapter = await gpu.requestAdapter({ powerPreference });
    if (!adapter) throw new WebGPUUnavailable("No WebGPU adapter");
    if (adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter)
      throw new WebGPUUnavailable("WebGPU offered a fallback adapter");

    const context = canvas.getContext("webgpu");
    if (!context) throw new WebGPUUnavailable("WebGPU canvas unavailable");
    const device = await adapter.requestDevice();
    let msaa;
    function dispose() {
      msaa?.destroy();
      context.unconfigure?.();
      device.destroy();
    }
    try {
      device.pushErrorScope("validation");
      const format = gpu.getPreferredCanvasFormat();
      context.configure({ device, format, alphaMode: "premultiplied" });
      const module = device.createShaderModule({ code: `
        struct Camera {
          viewport: vec2f, offset: vec2f, size: vec2f, scale: f32, opacity: f32,
        }
        @group(0) @binding(0) var<uniform> camera: Camera;
        struct Vertex {
          @builtin(position) position: vec4f,
          @location(0) tint: vec4f,
        }
        fn project(pos: vec2f) -> vec4f {
          let uv = (pos * camera.scale + camera.offset) / camera.viewport;
          return vec4f(uv * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
        }
        @vertex fn link(@location(0) pos: vec2f) -> Vertex {
          let rgb = vec3f(${dark ? "0.68,0.75,0.89" : "0.25,0.34,0.51"});
          return Vertex(project(pos), vec4f(rgb, 1) * camera.opacity);
        }
        @vertex fn box(@location(0) pos: vec2f, @location(1) rgb: vec3f,
                       @builtin(vertex_index) index: u32) -> Vertex {
          let corner = vec2f(f32(index & 1u), f32(index >> 1u));
          return Vertex(project(pos + camera.size * corner), vec4f(rgb, 1));
        }
        @fragment fn pixel(input: Vertex) -> @location(0) vec4f { return input.tint; }
      ` });
      const camera = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const uniforms = new Float32Array(8);
      const samples = antialias ? 4 : 1;
      const blend = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
      async function batch(data, node) {
        if (!data.length) return null;
        const buffer = device.createBuffer({
          size: data.byteLength, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true,
        });
        new Float32Array(buffer.getMappedRange()).set(data);
        buffer.unmap();
        const attributes = [{ shaderLocation: 0, offset: 0, format: "float32x2" }];
        if (node) attributes.push({ shaderLocation: 1, offset: 8, format: "float32x3" });
        const pipeline = await device.createRenderPipelineAsync({
          layout: "auto",
          vertex: { module, entryPoint: node ? "box" : "link", buffers: [{
            arrayStride: node ? 20 : 8, stepMode: node ? "instance" : "vertex", attributes,
          }] },
          fragment: { module, entryPoint: "pixel", targets: [{ format, blend: { color: blend, alpha: blend } }] },
          primitive: { topology: node ? "triangle-strip" : "line-list" },
          multisample: { count: samples },
        });
        const group = device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: camera } }],
        });
        return pass => {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, group);
          pass.setVertexBuffer(0, buffer);
          if (node) pass.draw(4, data.length / 5);
          else pass.draw(data.length / 2);
        };
      }
      const [lines, nodes] = await Promise.all([batch(points, false), batch(boxes, true)]);
      const error = await device.popErrorScope();
      if (error) throw error;
      return {
        backend: "webgpu", device,
        render(w, h, x, y, z, alpha, sync) {
          uniforms.set([w, h, x, y, width, height, z, alpha]);
          device.queue.writeBuffer(camera, 0, uniforms);
          const target = context.getCurrentTexture().createView();
          if (antialias && (msaa?.width !== canvas.width || msaa?.height !== canvas.height)) {
            msaa?.destroy();
            msaa = device.createTexture({
              size: [canvas.width, canvas.height], sampleCount: samples,
              format, usage: GPUTextureUsage.RENDER_ATTACHMENT,
            });
          }
          const encoder = device.createCommandEncoder();
          const pass = encoder.beginRenderPass({ colorAttachments: [{
            view: msaa ? msaa.createView() : target, resolveTarget: msaa ? target : undefined,
            loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: msaa ? "discard" : "store",
          }] });
          lines?.(pass);
          nodes?.(pass);
          pass.end();
          device.queue.submit([encoder.finish()]);
          if (sync) return device.queue.onSubmittedWorkDone();
        },
        dispose,
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  // The vertex buffers stay resident while the camera moves. One draw for the
  // relationships, one instanced strip for all node rectangles.
  function webgl(canvas, points, boxes, width, height, dark, antialias) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias, depth: false });
    if (!gl) return null;
    const program = gl.createProgram();
    function shader(kind, source) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, "#version 300 es\n" + source);
      gl.compileShader(s);
      gl.attachShader(program, s);
      gl.deleteShader(s);
    }
    shader(gl.VERTEX_SHADER, `
      layout(location=0) in vec2 origin;
      layout(location=1) in vec3 color;
      uniform vec2 viewport, offset, size;
      uniform float scale, opacity;
      uniform bool node;
      out vec4 tint;
      void main() {
        vec2 pos = origin;
        if (node) pos += size * vec2(gl_VertexID & 1, gl_VertexID >> 1);
        vec2 screen = ((pos * scale + offset) / viewport) * 2. - 1.;
        gl_Position = vec4(screen.x, -screen.y, 0., 1.);
        tint = node ? vec4(color, 1.) : vec4(${dark ? "0.68,0.75,0.89" : "0.25,0.34,0.51"}, opacity);
      }`);
    shader(gl.FRAGMENT_SHADER, `
      precision mediump float;
      in vec4 tint;
      out vec4 pixel;
      void main() { pixel = tint; }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    function buffer(data, node) {
      const vao = gl.createVertexArray(), vbo = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, node ? 20 : 8, 0);
      if (node) {
        gl.vertexAttribDivisor(0, 1);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
        gl.vertexAttribDivisor(1, 1);
      }
      return { vao, vbo };
    }
    const lines = buffer(points, false), nodes = buffer(boxes, true);
    const uniform = name => gl.getUniformLocation(program, name);
    const viewport = uniform("viewport"), offset = uniform("offset"), scale = uniform("scale"), node = uniform("node");
    const opacity = uniform("opacity");
    gl.uniform2f(uniform("size"), width, height);
    return {
      backend: "webgl2",
      render(w, h, x, y, z, alpha, sync) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(viewport, w, h);
        gl.uniform2f(offset, x, y);
        gl.uniform1f(scale, z);
        gl.uniform1f(opacity, alpha);
        gl.uniform1i(node, 0);
        gl.bindVertexArray(lines.vao);
        gl.drawArrays(gl.LINES, 0, points.length / 2);
        gl.uniform1i(node, 1);
        gl.bindVertexArray(nodes.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, boxes.length / 5);
        if (sync) {
          gl.finish();
          if (gl.getError() !== gl.NO_ERROR) throw Error("WebGL scene draw failed");
        }
      },
      dispose() {
        for (const b of [lines, nodes]) {
          gl.deleteBuffer(b.vbo);
          gl.deleteVertexArray(b.vao);
        }
        gl.deleteProgram(program);
      },
    };
  }

  async function create(host, graph, options = {}) {
    const backend = options.backend ?? "auto";
    if (!["auto", "webgpu", "webgl2", "2d"].includes(backend)) throw RangeError("Unknown scene backend");
    const { count } = graph;
    if (!Number.isInteger(count) || count < 0 || count > 10000 || !Array.isArray(graph.edges) ||
        graph.edges.length > 100000 || graph.edges.length % 2)
      throw RangeError("Expected up to 10,000 nodes and 50,000 endpoint pairs");
    const edges = Array.from(graph.edges), labels = Array.from(graph.labels || []);
    const started = performance.now();
    const { xy, width, height, heads, next, workers } =
      await globalThis.capillary.invoke("scene.layout", { count, edges, xy: graph.xy || [] });
    const layoutMs = performance.now() - started;
    const fills = Array.from({ length: count }, (_, i) =>
      /^#[\da-f]{6}$/i.test(graph.colors?.[i]) ? graph.colors[i] : "#4558bc");
    const points = new Float32Array(edges.length * 2), boxes = new Float32Array(count * 5);
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (let i = 0; i < count; i++) {
      const x = xy[2*i], y = xy[2*i+1], c = parseInt(fills[i].slice(1), 16);
      boxes.set([x, y, (c >> 16) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255], i * 5);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + width);
      bottom = Math.max(bottom, y + height);
    }
    edges.forEach((id, j) => {
      points[2*j] = xy[id*2] + width/2;
      points[2*j+1] = xy[id*2+1] + height/2;
    });
    const surface = document.createElement("div");
    surface.style.cssText = "position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;cursor:grab";
    surface.tabIndex = 0;
    surface.setAttribute("aria-label", "Diagram. Arrows pan, plus and minus zoom, zero fits, Enter opens selection.");
    function layer() {
      const el = document.createElement("canvas");
      el.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
      return el;
    }
    const overlay = layer(), ctx = overlay.getContext("2d");
    if (!ctx) throw Error("Scene requires a Canvas 2D context");
    surface.append(overlay);
    const events = new AbortController(), signal = events.signal;
    let x = 0, y = 0, z = 1, selected = null, frame = 0, drag = null, closed = false;
    const geometry = [points, boxes, width, height, options.dark, options.antialias ?? (edges.length / 2 < 20000)];
    let renderer = null, base, fallbackReason = null;
    function record(reason) {
      fallbackReason = fallbackReason ? fallbackReason + " · " + reason : reason;
    }
    function startGL() {
      // A canvas that acquired a WebGPU context cannot switch context types.
      base = layer();
      try {
        renderer = webgl(base, ...geometry);
      } catch {
        renderer = null;
      }
      if (!renderer) record("WebGL2 unavailable");
      else base.addEventListener("webglcontextlost", () => fail("WebGL2 context lost"), { signal });
    }
    function fail(reason) {
      if (closed || !renderer) return;
      const previous = renderer;
      renderer = null;
      previous.dispose();
      base.remove();
      record(reason);
      if (previous.backend === "webgpu") {
        startGL();
        if (renderer) surface.prepend(base);
      }
      request();
      options.onBackendChange?.(renderer?.backend ?? "2d", fallbackReason);
    }
    if (backend === "auto" || backend === "webgpu") {
      base = layer();
      try {
        const active = await webgpu(base, ...geometry, options.powerPreference);
        renderer = active;
        // Disposing a WebGPU device also resolves its lost promise.
        active.device.lost.then(() => {
          if (renderer === active) fail("WebGPU device lost");
        });
        active.device.addEventListener("uncapturederror", () => {
          if (renderer === active) fail("WebGPU rendering error");
        }, { signal });
      } catch (error) {
        renderer?.dispose();
        renderer = null;
        record(error instanceof WebGPUUnavailable ? error.message : "WebGPU initialization failed");
      }
    }
    if (!renderer && backend !== "2d") startGL();
    if (renderer) surface.prepend(base);
    const incident = [];
    let w = 0, h = 0;
    function hit(sx, sy) {
      const px = (sx - x) / z, py = (sy - y) / z;
      // Same sparse grid and paint order as scene.Geometry.hit in Blood.
      const col = Math.floor((px + 1000000) / width), row = Math.floor((py + 1000000) / height);
      let best = 0;
      for (let j = 0; j < 4; j++) {
        const k = Math.abs((col - j%2) * 73856093 + (row - (j>>1)) * 19349663) % heads.length;
        for (let item = heads[k]; item > best; item = next[item-1]) {
          const dx = px - xy[2*item-2], dy = py - xy[2*item-1];
          if (dx >= 0 && dx < width && dy >= 0 && dy < height) best = item;
        }
      }
      return best ? best - 1 : null;
    }
    function draw(sync = false) {
      cancelAnimationFrame(frame);
      frame = 0;
      if (closed || !w || !h) return;
      const ratio = Math.min(devicePixelRatio || 1, 2);
      for (const layer of renderer ? [base, overlay] : [overlay]) {
        if (layer.width !== Math.round(w*ratio)) layer.width = Math.round(w*ratio);
        if (layer.height !== Math.round(h*ratio)) layer.height = Math.round(h*ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const alpha = Math.min(0.58, Math.max(0.045, z * 1.25));
      let done;
      if (renderer) {
        try {
          done = renderer.render(w, h, x, y, z, alpha, sync);
        } catch {
          fail(renderer.backend === "webgpu" ? "WebGPU draw failed" : "WebGL2 draw failed");
          return draw(sync);
        }
      } else {
        ctx.strokeStyle = options.dark ? "#adc0e4" : "#415782";
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 1;
        for (let start = 0; start < points.length; start += 4096) {
          ctx.beginPath();
          for (let j = start; j < Math.min(start+4096, points.length); j += 4) {
            ctx.moveTo(x+points[j]*z, y+points[j+1]*z);
            ctx.lineTo(x+points[j+2]*z, y+points[j+3]*z);
          }
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      const bw = width*z, bh = height*z, label = bw >= 85 && labels.length;
      if (selected !== null) {
        ctx.strokeStyle = options.dark ? "#ffe78a" : "#df6800";
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const j of incident) {
          const ax = points[2*j], ay = points[2*j+1];
          const dx = points[2*j+2]-ax, dy = points[2*j+3]-ay;
          // Stop at the box boundaries, keeping both labels readable.
          const t = 0.5 / Math.max(Math.abs(dx)/width, Math.abs(dy)/height);
          if (t >= 0.5) continue;
          ctx.moveTo(x+(ax+dx*t)*z, y+(ay+dy*t)*z);
          ctx.lineTo(x+(ax+dx*(1-t))*z, y+(ay+dy*(1-t))*z);
        }
        ctx.stroke();
      }
      if (label || !renderer) {
        ctx.font = "600 " + Math.min(16, Math.max(11, 13*z)) + "px system-ui";
        ctx.textBaseline = "middle";
        for (let i = 0; i < count; i++) {
          const a = x+xy[i*2]*z, b = y+xy[i*2+1]*z;
          if (a+bw < 0 || b+bh < 0 || a > w || b > h) continue;
          if (!renderer) {
            ctx.fillStyle = fills[i];
            ctx.fillRect(a,b,bw,bh);
          }
          if (label && labels[i]) {
            ctx.fillStyle = boxes[i*5+2]*0.3 + boxes[i*5+3]*0.59 + boxes[i*5+4]*0.11 > 0.6 ? "#10131b" : "#fff";
            ctx.fillText(labels[i], a+8, b+bh/2, bw-16);
          }
        }
      }
      if (selected !== null) {
        ctx.lineWidth = 3;
        ctx.strokeRect(x+xy[selected*2]*z-3, y+xy[selected*2+1]*z-3, bw+6, bh+6);
      }
      return done;
    }
    function request() {
      if (!frame && !closed) frame = requestAnimationFrame(() => draw());
    }
    function pan(dx, dy) {
      x += dx;
      y += dy;
      request();
    }
    function zoom(factor, px = w/2, py = h/2) {
      const scale = Math.max(0.00001, Math.min(5, z*factor));
      x = px - (px-x)*scale/z;
      y = py - (py-y)*scale/z;
      z = scale;
      request();
    }
    function fit() {
      if (!count) { request(); return; }
      z = Math.min(1.4, Math.max(1,w-64)/(right-left), Math.max(1,h-64)/(bottom-top));
      x = w/2 - (right+left)*z/2;
      y = h/2 - (bottom+top)*z/2;
      request();
    }
    function select(index, focus = false) {
      if (index !== null && (!Number.isInteger(index) || index < 0 || index >= count)) throw RangeError("Unknown scene node");
      selected = index;
      incident.length = 0;
      if (index !== null) {
        for (let j = 0; j < edges.length; j += 2)
          if (edges[j] === index || edges[j+1] === index) incident.push(j);
      }
      if (index !== null && focus) {
        z = Math.max(z, 1);
        x = w/2 - (xy[2*index]+width/2)*z;
        y = h/2 - (xy[2*index+1]+height/2)*z;
      }
      request();
      options.onSelect?.(index);
    }
    function at(event) {
      const rect = surface.getBoundingClientRect();
      return [event.clientX - rect.left, event.clientY - rect.top];
    }
    surface.addEventListener("wheel", e => {
      e.preventDefault();
      zoom(Math.exp(-Math.max(-1, Math.min(1, e.deltaY * (e.deltaMode ? 0.05 : 0.002)))), ...at(e));
    }, { passive: false, signal });
    surface.addEventListener("pointerdown", e => {
      if (drag || e.button !== 0) return;
      surface.focus({ preventScroll: true });
      surface.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, px: e.clientX, py: e.clientY, x, y, moved: false };
      surface.style.cursor = "grabbing";
    }, { signal });
    surface.addEventListener("pointermove", e => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX-drag.px, dy = e.clientY-drag.py;
      if (Math.hypot(dx, dy) >= 3) drag.moved = true;
      if (drag.moved) pan(drag.x+dx-x, drag.y+dy-y);
    }, { signal });
    function release(e) {
      if (drag?.id !== e.pointerId) return;
      const click = e.type === "pointerup" && !drag.moved;
      drag = null;
      surface.style.cursor = "grab";
      if (click) select(hit(...at(e)));
    }
    for (const type of ["pointerup","pointercancel","lostpointercapture"]) surface.addEventListener(type, release, { signal });
    surface.addEventListener("dblclick", e => {
      const index = hit(...at(e));
      if (index !== null) options.onActivate?.(index);
    }, { signal });
    surface.addEventListener("keydown", e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key) {
        case "ArrowUp": pan(0, 48); break;
        case "ArrowDown": pan(0, -48); break;
        case "ArrowLeft": pan(48, 0); break;
        case "ArrowRight": pan(-48, 0); break;
        case "+": case "=": zoom(1.25); break;
        case "-": zoom(0.8); break;
        case "0": fit(); break;
        case "Enter": if (selected !== null) options.onActivate?.(selected); break;
        default: return;
      }
      e.preventDefault();
    }, { signal });
    function resize() {
      const nw = surface.clientWidth, nh = surface.clientHeight;
      const initial = !w || !h;
      if (!initial) pan((nw-w)/2, (nh-h)/2);
      w = nw;
      h = nh;
      if (initial) fit();
    }
    const observer = new ResizeObserver(resize);
    host.append(surface);
    observer.observe(surface);
    resize();
    draw();
    return {
      get backend() { return renderer?.backend ?? "2d"; },
      get fallbackReason() { return fallbackReason; },
      get selected() { return selected; },
      get scale() { return z; },
      workers, layoutMs, draw, hit, pan, zoom, fit, select,
      dispose() {
        if (closed) return;
        closed = true;
        events.abort();
        cancelAnimationFrame(frame);
        observer.disconnect();
        renderer?.dispose();
        surface.remove();
      },
    };
  }
  metadata.canvas = Object.freeze({ create });
})
