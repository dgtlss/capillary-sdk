"""Optional real desktop check for the protected process helper and scheduler."""
from http.server import HTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "examples/jobs"))
import cli
from fixture import Bulletin


@unittest.skipUnless(os.environ.get("CAPILLARY_TEST_JOBS") == "1" and cli.SYSTEM in ("macos", "windows"),
                     "set CAPILLARY_TEST_JOBS=1 in a macOS or Windows desktop session")
class DesktopJobTests(unittest.TestCase):
    def test_bulletin(self):
        with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Bulletin) as server:
            folder = Path(tmp).resolve()
            project = folder / "Bulletin"
            shutil.copytree(ROOT / "examples/jobs", project, ignore=shutil.ignore_patterns(".capillary"))
            network = project / "network.json"
            network.write_text(network.read_text().replace(":18765/", f":{server.server_port}/"))
            queue = folder / "queue"
            queue.mkdir(mode=0o700)
            jobs = [sys.executable, ROOT / "capillary", "network", "jobs"]
            options = [project, "--allow-loopback", "--directory", queue]
            subprocess.run([*jobs, "helper", "bulletin", *options], check=True)
            bundle, exe = cli.build(project, "smoke")
            helper = "capillary-jobs" + (".exe" if os.name == "nt" else "")
            shutil.copy2(queue / helper, exe.parent / helper)
            if cli.SYSTEM == "macos":
                cli.run("codesign", "--force", "--sign", "-", exe.parent / helper)
                cli.run("codesign", "--force", "--sign", "-", bundle)
            script = folder / "smoke.js"
            script.write_text("""
                const button = document.querySelector("button");
                const output = document.querySelector("output");
                async function until(test) {
                    for (let i = 0; i < 150; i++) {
                        if (test()) return;
                        await new Promise(resolve => setTimeout(resolve, 100));
                    }
                    throw Error(output.textContent);
                }
                await until(() => !button.disabled);
                button.click();
                await until(() => output.textContent.startsWith("Downloaded"));
                return {bulletin: document.querySelector("#bulletin").textContent};
            """)
            env = dict(os.environ, CAP_TEST_DIR=str(folder), CAP_TEST_SCRIPT=str(script), CAP_TEST_WINDOW="main")
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with subprocess.Popen([*jobs, "run", *options, "--desktop", "bulletin", "--wait", "30",
                                       "--limit", "1"]) as scheduler:
                    try:
                        subprocess.run([exe], env=env, check=True, timeout=40)
                        report = json.loads((folder / "result.json").read_bytes())
                        self.assertIn("All platforms open", report["result"]["bulletin"])
                        self.assertEqual(scheduler.wait(timeout=5), 0)
                    finally:
                        if scheduler.poll() is None:
                            scheduler.terminate()
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
