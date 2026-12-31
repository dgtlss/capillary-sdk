if (capillary.window.id === "panel") {
  const button = document.querySelector("button");
  // WebKitGTK must finish the cross-window click before the target
  // disappears. Queue the close on the following event-loop turn.
  button.onclick = () => setTimeout(() => capillary.window.close(), 0);
  const denied = request => request.then(() => "allowed", error => error.code);
  Promise.all([
    denied(capillary.clipboard.readText()),
    denied(capillary.notifications.show("Panel")),
  ]).then(codes => { document.querySelector("output").value = codes.join(","); });
}
