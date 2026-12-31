capillary.once("probe", async status => {
  const local = await fetch("style.css");
  const css = await local.text();
  await capillary.invoke("report", {
    status, id: capillary.app.id, platform: capillary.app.platform,
    local: local.ok && css.includes(".stepper"),
    isolated: !window.webkit?.messageHandlers?.capillaryTest && !window.require,
  });
});
