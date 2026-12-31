"""Drive Studio, the generated Field Kit app and its dev watcher in a disposable desktop session."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import launch


def smoke(root, script, env):
    return subprocess.Popen([*launch.CLI, "smoke", root, "--script", script, "--minimum", "--timeout", "140"],
                            env=env, start_new_session=os.name != "nt")


def main():
    with tempfile.TemporaryDirectory(prefix="capillary-builder-") as temp:
        session = Path(temp).resolve()
        generated = session / "Field Kit"
        panel = launch.Studio(session, launch.ROOT / "templates/basic")
        panel.write()

        def decide(message=None, *, creating=False):
            if creating:
                return str(session)
            if message and str(generated) in message and (
                message.startswith("Create Field Kit · ") or
                (panel.root == generated and message.startswith("Dev · Field Kit ") and "sensitive" in message)
            ):
                return "yes"
            raise AssertionError("Unexpected native request")

        env = dict(os.environ, CAP_DEV_BACKGROUND="1", CAP_STUDIO_SESSION=str(session))
        script = launch.STUDIO / "tests/builder_smoke.js"
        app = smoke(launch.STUDIO, script, env)
        changed = False
        try:
            with patch("launch.dialog", side_effect=decide), patch.dict(os.environ, CAP_DEV_BACKGROUND="1"):
                while app.poll() is None:
                    panel.tick()
                    if not changed and any("Page ready" in row["message"] for row in panel.state["logs"]):
                        assert panel.root == generated
                        path = generated / "web/main.js"
                        path.write_text(path.read_text(encoding="utf-8") +
                                        '\nconsole.error("Probe <svg>");\n', encoding="utf-8")
                        changed = True
                    time.sleep(.05)
            if app.returncode or not changed or panel.job or panel.state["logs"]:
                raise RuntimeError("Studio did not finish the debug session cleanly")
        finally:
            if panel.job:
                launch.terminate(panel.job)
            launch.terminate(app)

        subprocess.run([*launch.CLI, "test", generated], check=True)
        # Exercise a real native button in addition to the generated page smoke checks.
        check = session / "controls.js"
        check.write_text("""
await capillaryTest.control("kit1", "pack");
for (let i=0; i<100 && document.querySelector("output").value!=="1"; i++) {
  await new Promise(resolve=>setTimeout(resolve,30));
}
if (document.querySelector("output").value!=="1") throw Error("Native control did not reach the page");
""" + (generated / "tests/smoke.js").read_text(encoding="utf-8"), encoding="utf-8")
        result = smoke(generated, check, os.environ).wait()
        if result:
            raise RuntimeError("Generated app smoke failed")


if __name__ == "__main__":
    main()
