const check = (ok, message) => { if (!ok) throw Error(message); };
const { sqlite, secure, fs, http, process, notifications } = capillary;
await sqlite.query("CREATE TABLE notes (body TEXT)");
await sqlite.query("INSERT INTO notes VALUES (?)", ["It's 🌍"]);
check((await sqlite.query("SELECT body FROM notes"))[0].body === "It's 🌍", "SQL bind");
await secure.set("session", "abc");
check(await secure.get("session") === "abc", "Secure storage");
await secure.remove("session");
check(await secure.get("session") === null, "Remove secret");
await fs.write("notes/test.txt", "hello");
check(await fs.read("notes/test.txt") === "hello", "Read");
check((await fs.list("notes"))[0] === "test.txt", "List");
check(await fs.stat("notes/test.txt") > 0, "Stat");
let changed = false;
const stop = await fs.watch("notes/test.txt", time => { changed = time === null; }, { interval: 100 });
await fs.remove("notes/test.txt");
for (let i = 0; i < 50 && !changed; i++) await new Promise(resolve => setTimeout(resolve, 40));
stop();
check(changed, "Watch file removal");
const prefs = capillary.settings("prefs", {defaults: {count: 0}});
await Promise.all([1,2].map(() => prefs.update(({count}) => ({count: count + 1}))));
check((await prefs.get()).count === 2, "Settings update");
check(await fs.read("notes/test.txt") === null, "Remove file");
for (const call of [() => fs.read("../Data.sqlite"), () => process.run("unlisted"),
                    () => http.request("https://unlisted.invalid"), () => sqlite.query("ATTACH 'test' AS other")]) {
  check(await call().then(() => false, error => ["forbidden","invalid_argument","sqlite","service"].includes(error.code)), "Expected access denial for " + call);
}
await notifications.show("Probe", "Testing");
return { services: true };
