"use strict";
const atlas = (async () => {
  const graph = { count: 10000, edges: [], colors: [], labels: [] };
  const palette = ["#6bacff", "#59c2a4", "#ac91fa", "#72cada", "#e9b36e"];
  // 100 local clusters. A fifth edge connects adjacent clusters.
  for (let i = 0; i < graph.count; i++) {
    const cluster = Math.floor(i / 100);
    graph.colors.push(palette[cluster % palette.length]);
    graph.labels.push("Node " + (i + 1));
    for (const step of [1, 3, 7, 13]) graph.edges.push(i, cluster * 100 + (i + step) % 100);
    graph.edges.push(i, (i + 100) % graph.count);
  }
  const host = document.querySelector("main");
  const input = document.querySelector("input");
  const status = document.querySelector("#status");
  const names = { webgpu: "WebGPU", webgl2: "WebGL2", "2d": "Canvas 2D" };
  let layout = "";
  function showBackend(backend, reason) {
    status.textContent = [names[backend], reason, layout].filter(Boolean).join(" · ");
  }
  const scene = await capillary.canvas.create(host, graph, {
    dark: true,
    onBackendChange: showBackend,
    onSelect(i) {
      if (i !== null) input.value = i + 1;
      document.querySelector("#selected").textContent = i === null
        ? "Drag to pan · Scroll to zoom · Click to select"
        : graph.labels[i] + " · 10 connections";
    },
    onActivate(i) { scene.select(i, true); },
  });
  layout = scene.workers + " worker slots · " + Math.round(scene.layoutMs) + " ms layout round trip";
  showBackend(scene.backend, scene.fallbackReason);
  document.querySelector("form").onsubmit = event => {
    event.preventDefault();
    scene.select(input.valueAsNumber - 1, true);
  };
  document.querySelector("#fit").onclick = () => scene.fit();
  document.querySelector("#out").onclick = () => scene.zoom(0.8);
  document.querySelector("#in").onclick = () => scene.zoom(1.25);
  return { host, graph, scene };
})();
atlas.catch(error => { document.querySelector("#status").textContent = error.message; });
