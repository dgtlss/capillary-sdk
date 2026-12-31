"""Optional end-to-end test. Requires a macOS desktop session and Blood."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import cli
import servicekit

SCRIPT = """
const denied = await capillary.process.run("cap-servicekit", { op: "append" });
if (denied.error !== "forbidden") throw Error("Unexpected permission");
document.querySelector("button").click();
for (let i = 0; i < 150 && document.querySelector("button").disabled; i++) {
  await new Promise(resolve => setTimeout(resolve, 50));
}
const image = document.querySelector("img");
if (image.hidden) throw Error(document.querySelector("output").textContent);
await image.decode();
if (image.naturalHeight !== 960) throw Error("Wrong page dimensions");
return { proof: document.querySelector("#count").textContent };
"""


def main():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp).resolve()
        project = folder / "example"
        shutil.copytree(ROOT / "examples/servicekit", project, ignore=shutil.ignore_patterns(".capillary"))
        config = servicekit.report(project)
        bundle, exe = cli.build(project, "smoke")
        helper = exe.parent / servicekit.HELPER
        servicekit._compile(config, helper, test=True)
        for target in (helper, bundle):
            cli.run("codesign", "--force", "--sign", "-", target)
        cli.run("codesign", "--verify", "--strict", "--deep", bundle)
        script = folder / "smoke.js"
        script.write_text(SCRIPT)
        env = dict(os.environ, CAP_TEST_DIR=str(folder), CAP_TEST_WINDOW="main", CAP_TEST_SCRIPT=str(script))
        cli.run(exe, env=env, cwd=folder, timeout=30)
        print(json.loads((folder / "result.json").read_text()))
        archive, = (folder / config["id"] / "ServiceKit").glob("*.zip")
        with zipfile.ZipFile(archive) as proof:
            assert proof.testzip() is None and len(proof.namelist()) == 2
            assert proof.read(archive.stem + ".pdf").startswith(b"%PDF")
            assert proof.read(archive.stem + ".png").startswith(b"\x89PNG")


if __name__ == "__main__":
    main()
