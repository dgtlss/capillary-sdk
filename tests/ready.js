if (!window.capillary || !document.body || !document.body.childElementCount) {
  throw new Error("Expected a local document and the Capillary bridge.");
}
return { window: capillary.window.id, title: document.title };
