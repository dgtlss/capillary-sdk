// Exercise the app's real Blood session with controlled I/O failures.
for (let i = 0; i < 200 && !document.body.dataset.loaded; ++i) {
  await new Promise(resolve => setTimeout(resolve, 15));
}
if (!document.body.dataset.loaded) throw new Error("Initial load failed.");
const app = capillary;
const initial = await app.invoke("palette.read");
const disk = [{ ...initial.current, name: "Do not overwrite" }];
const initialDisk = JSON.stringify(disk);
let writes = 0;
let unreadable = true;
const subject = createInkLibrary({
  invoke: app.invoke,
  store: {
    async get() {
      if (unreadable) throw new Error("Unreadable store");
      return disk;
    },
    async set() { writes++; throw new Error("Disk full"); },
  },
});
const expectFailure = async promise => {
  if (await promise.then(() => true, () => false)) throw new Error("Expected rejection");
};
await expectFailure(subject.load());
await expectFailure(subject.change("library.save", "Bad overwrite"));
if (subject.ready || writes !== 0) throw new Error("A write followed a read failure");
unreadable = false;
await subject.load();
await app.invoke("palette.select", initial.presets.length);
const before = await app.invoke("palette.read");
await expectFailure(subject.change("library.save", "Failed rename"));
await expectFailure(subject.change("library.delete", 0));
const after = await app.invoke("palette.read");
if (JSON.stringify(before) !== JSON.stringify(after) || writes !== 2 || JSON.stringify(disk) !== initialDisk) {
  throw new Error("Library, current name or history changed after failure");
}
return { failedReadProtected: true, retainedCurrent: after.current.name, failedWrites: writes };
