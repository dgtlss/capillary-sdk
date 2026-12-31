"""Exercise a mapped resource and retained dynamic output across a real Blood live swap."""
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
PROBE = """
(async () => {
  if (await capillary.buffer("hidden").then(() => true, e => e.code !== "forbidden")) throw Error("grant");
  if (await fetch("/.capillary-buffer/hidden/0/16").then(r => r.ok, () => false)) throw Error("raw grant");
  if (await capillary.buffer("wave").then(() => true, e => e.code !== "buffer_unavailable")) throw Error("unpublished");
  const labels = await capillary.buffer("labels");
  if (labels.columns.first[0] !== 83) throw Error("label");
  await capillary.invoke("generate", false);
  const sample = async () => (await capillary.buffer.read("wave", 4194308, 1))[0];
  for (const key of ["wave", "labels", "missing"]) {
    const denied = await capillary.invoke("bad", key).then(() => false, e => e.code === "bad_buffer");
    if (!denied) throw Error("bad output " + key);
  }
  if (await sample() !== 1) throw Error("initial");
  console.info("buffer before swap");
  while (await capillary.invoke("version") === 1) await new Promise(resolve => setTimeout(resolve, 80));
  if (await sample() !== 1) throw Error("lost prior snapshot");
  await capillary.invoke("generate", false);
  if (await sample() !== 2) throw Error("replacement");
  console.info("buffer after swap");
})().catch(e => console.error("buffer failure", String(e)));
"""


def probe(folder):
    root = folder / "project"
    shutil.copytree(ROOT / "examples/buffers", root, ignore=shutil.ignore_patterns(".capillary"))
    (root / "web/wave.js").write_text(PROBE)
    manifest = root / "capillary.json"
    config = json.loads(manifest.read_text())
    config["buffers"]["hidden"] = dict(config["buffers"]["labels"], windows=["other"])
    manifest.write_text(json.dumps(config))
    app = root / "src/main.blood"
    source = app.read_text().replace('["generate"]', '["generate", "version", "bad"]')
    source = source.replace('windows: [', 'windows: [capillary.Window { id: "other", title: "Other", visible: false }, ')
    source = source.replace('    if req.kind', '''    if req.name == "version" { return capillary.ok(1u64) }
    if req.name == "bad" { return capillary.buffer(req.decode<str>()?, [1]) }
    if req.kind''')
    app.write_text(source)
    log = folder / "dev.log"
    with log.open("w") as out:
        child = subprocess.Popen([sys.executable, ROOT / "capillary", "dev", "--live", root],
                                 env=dict(os.environ, CAP_DEV_BACKGROUND="1"), stdout=out, stderr=subprocess.STDOUT)
    try:
        for marker in ("buffer before swap", "buffer after swap"):
            for _ in range(900):
                text = log.read_text()
                if child.poll() is not None or "buffer failure" in text or text.count("buffer before swap") > 1:
                    raise RuntimeError(text)
                if marker in text:
                    break
                time.sleep(0.1)
            else:
                raise TimeoutError(text)
            if marker == "buffer before swap":
                app.write_text(source.replace("ok(1u64)", "ok(2u64)").replace("{ phase }", "{ phase + 1 }"))
        print("Mapped file, dynamic publication, live retention and replacement passed.")
    finally:
        if child.poll() is None:
            child.send_signal(signal.SIGINT)
            child.wait(timeout=15)


if __name__ == "__main__" and sys.platform in ("darwin", "linux"):
    with tempfile.TemporaryDirectory(prefix="capillary-buffer-live-") as tmp:
        probe(Path(tmp))
