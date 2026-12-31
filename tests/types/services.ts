/// <reference path="../../renderer/capillary.d.ts" />
const preferences = capillary.settings("prefs", {defaults: { count: 1 }});
preferences.update(({count}) => ({count: count + 1}));
// @ts-expect-error Incorrect schema
preferences.set({count: false});
capillary.sqlite.query<{id: number}>("SELECT ? AS id", [3]).then(rows => rows[0].id.toFixed());
capillary.fs.watch("notes.txt", mtime => { if (mtime) new Date(mtime); }).then(stop => stop());
