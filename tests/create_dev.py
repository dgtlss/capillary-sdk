"""Time a fresh create through native navigation, then exercise both live edits."""
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time

SDK = Path(__file__).resolve().parents[1]


def probe(folder, archive=None):
    project = folder / "my-app"
    log = folder / "dev.log"
    launcher = folder / "prefix/bin" if archive else SDK
    env = dict(os.environ, PATH=str(launcher) + os.pathsep + os.environ["PATH"], CAP_DEV_BACKGROUND="1")
    if archive:
        sys.path.insert(0, str(SDK / "tools"))
        import install_release
        import sdk
        version = (SDK / "VERSION").read_text().strip()
        sdk.validate(archive, version)
        installer = folder / "install.sh"
        install_release.render(install_release.TEMPLATES / "install.sh", installer, version, archive)
    start = time.monotonic()
    if archive:
        subprocess.run(["sh", installer, "--archive", archive, "--prefix", folder / "prefix"], check=True, env=env)
    subprocess.run(["capillary", "create", "my-app"], cwd=folder, env=env, check=True)
    with log.open("wb") as output:
        child = subprocess.Popen(["capillary", "dev"], cwd=project, env=env,
                                 stdout=output, stderr=subprocess.STDOUT)

    def expect(marker):
        deadline = time.monotonic() + 120
        while child.poll() is None and time.monotonic() < deadline:
            text = log.read_text(encoding="utf-8")
            if marker in text:
                return
            if "Rebuild failed" in text or "[main] uncaught" in text:
                break
            time.sleep(0.01)
        raise RuntimeError(f"Missing {marker}\n{log.read_text(encoding='utf-8')}")

    def replace(file, source):
        temporary = file.with_name(".edit")
        temporary.write_text(source, encoding="utf-8")
        temporary.replace(file)

    try:
        expect("Capillary ready: main")
        label = "Local SDK install + create" if archive else "Fresh create"
        print(f"{label} through main webview navigation: {time.monotonic() - start:.2f} s", flush=True)
        js = project / "web/main.js"
        source = js.read_text(encoding="utf-8")
        replace(js, source + """
globalThis.retained = "yes";
capillary.invoke("change", 1).then(n => console.info("initial count", n));
""")
        expect("[main] info initial count 1")
        blood = project / "src/main.blood"
        replace(blood, blood.read_text(encoding="utf-8").replace("state.count + step", "state.count + step * 2"))
        expect("Published Blood candidate")
        replace(js, source + """
capillary.invoke("change", 1).then(n => console.info("restored", globalThis.retained, n));
""")
        expect("[main] info restored yes 3")
        if log.read_text(encoding="utf-8").count("Capillary ready: main") != 1:
            raise RuntimeError("Unexpected webview navigation")
        print("The original window, JavaScript value and Blood count survived both edits.")
    finally:
        if child.poll() is None:
            child.send_signal(signal.SIGINT)
            child.wait(timeout=15)


if __name__ == "__main__" and sys.platform in ("darwin", "linux"):
    with tempfile.TemporaryDirectory(prefix="capillary-create-") as temp:
        probe(Path(temp), Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None)
