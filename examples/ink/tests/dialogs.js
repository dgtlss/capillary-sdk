// File selection uses a test-only temporary path. Cancellation drives real panels.
const check = (value, message) => { if (!value) throw new Error(message); };
const { dialog } = capillary;
const id = capillary.window.id;
const error = promise => promise.then(() => "accepted", cause => cause.code);
await capillaryTest.useTestFile(id);
check(await error(dialog.openText()) === "read", "Missing file should report an error");
const css = await capillary.invoke("palette.css");
const text = "/* Crème brûlée ☀ */\n" + css;
await capillaryTest.useTestFile(id);
check(await dialog.saveText("ink.css", text), "Save failed");
await capillaryTest.useTestFile(id);
const file = await dialog.openText();
check(file.name === "document.txt" && file.text === text, "Text or filename changed");
check(Object.keys(file).sort().join() === "name,text", "Unexpected file metadata");
const before = await capillary.invoke("palette.read");
const after = await capillary.invoke("palette.import", file.text);
check(before.current.colours.join() === after.current.colours.join(), "File import changed colours");
for (const save of [false, true]) {
  const pending = save ? dialog.saveText("ink.css", text) : dialog.openText();
  check(await error(dialog.openText()) === "busy", "Concurrent dialog was not blocked");
  await new Promise(resolve => setTimeout(resolve, 350));
  check(await capillaryTest.cancelDialog(id), "Expected an active native panel");
  check((await pending) === (save ? false : null), "Wrong cancellation result");
  check(!await capillaryTest.cancelDialog(id), "Dialog left open after cancellation");
}
return { fileRoundTrip: true, cancelledOpen: true, cancelledSave: true, concurrentBlocked: true };
