"""Run a real desktop task pool against the shipped Blood search engine."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def prepare(project):
    shutil.copytree(ROOT / "examples/buffers", project, ignore=shutil.ignore_patterns(".capillary"))
    manifest = project / "capillary.json"
    config = json.loads(manifest.read_text())
    config["tasks"] = {"workers": 8, "maxThreads": 8}
    config["buffers"]["hidden"] = dict(config["buffers"]["labels"], windows=["other"])
    app = project / "src/main.blood"
    source = app.read_text().replace('commands: ["generate"]',
                                     'commands: ["generate"]\n            compute: ["indexFiles", "search", "sumBytes"]')
    source = source.replace("windows: [", 'windows: [capillary.Window { id: "other", title: "Other", visible: false }, ')
    if sys.platform != "linux":
        config["services"] = {"fs": True}
        source = source.replace('title: "Waveform",', 'permissions: [.FileSystem], title: "Waveform",')
    app.write_text(source)
    manifest.write_text(json.dumps(config))
    (project / "web/wave.js").write_text("")
    (project / "tests/smoke.js").write_text("""
const check = (pass, message) => { if (!pass) throw Error(message); };
const code = task => task.then(() => "unexpected success", error => error.code);
const run = capillary.tasks.run;
const directory = Array.from({length: 40}, (_, i) =>
  new File([i === 13 ? "crème brûlée" : "one two three"], "notes" + i));
const seen = [];
const index = await run("indexFiles", {directory, concurrency: 8, onProgress: n => seen.push(n)});
check(index.count === 40 && seen.at(-1) === 100 && seen.length >= 3, "progress");
const [one, two] = await Promise.all([index.search("CRÈME"), index.search("two", {limit: 3})]);
check(one.length === 1 && one[0].id === "notes13", "unicode");
check(two.length === 3 && two[0].id === "notes0" && two[2].id === "notes2", "order");
check((await run("search", {index, text: "thee", fuzzy: true})).length === 20, "ranked fuzzy");
await index.close();
check(await code(index.search("one")) === "unknown_index", "index close");
check(await code(run("forbidden")) === "forbidden", "job grant");
check(await code(run("sumBytes", {buffer: "hidden"})) === "buffer_unavailable", "buffer grant");
const bytes = (await capillary.buffer("labels")).bytes;
check(await run("sumBytes", {buffer:"labels"}) === bytes.reduce((a,b) => a+b), "mapped buffer");
await capillary.invoke("generate", false);
const wave = await capillary.buffer("wave");
check(await run("sumBytes", {buffer:"wave"}) === wave.bytes.reduce((a,b) => a+b), "shared dynamic buffer");
const aborted = run("indexFiles", {directory});
aborted.cancel();
check(await code(aborted) === "cancelled", "cancel");
if (capillary.app.platform !== "linux") {
  await capillary.fs.write("notes/first.txt", "Capillary desktop");
  const local = await run("indexFiles", {directory: "notes", concurrency: 8});
  check((await local.search("desktop"))[0].id === "first.txt", "local files");
  await local.close();
}
""", encoding="utf-8")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        project = Path(tmp) / "tasks"
        prepare(project)
        subprocess.run([sys.executable, ROOT / "capillary", "smoke", project, "--timeout", "45"], check=True)
