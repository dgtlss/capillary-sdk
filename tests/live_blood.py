"""Run a disposable dev --live app in a real macOS or Linux webview."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time

CLI = [sys.executable, "-X", "utf8", Path(__file__).resolve().parents[1] / "capillary"]

SOURCE = '''namespace app

@derive(std.Json)
pub struct State { count: u64 = 0, note: str = "" }

pub fn start() -> State { State {} }

pub fn configure() -> capillary.App {
    capillary.App { windows: [capillary.Window { title: "Live probe", commands: ["step", "quit"], states: ["probe"] }] }
}

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply fails { std.json.Bad } {
    if req.kind != .Invoke { return capillary.empty() }
    if req.name == "quit" { ui.quit(); return capillary.empty() }
    state.count += 1
    if state.count == 1 {
        state.note = req.decode<str>()?
        ui.publish("probe", state.note)
    }
    capillary.ok("one/${steps.version()}/${state.count}/${state.note}")
}
'''

PROBE = '''
console.info("live boot");
(async () => {
    let previous;
    for (let index = 1;; index++) {
        const value = await capillary.invoke("step", index === 1 ? "retained" : "lost");
        const [app, pkg, count, note] = value.split("/");
        if (Number(count) !== index || note !== "retained") throw Error("lost state " + value);
        if (await capillary.state("probe").get() !== "retained") throw Error("lost published state");
        const version = app + "/" + pkg;
        if (previous !== version) console.info("version " + version);
        previous = version;
        if (version === "three/b") return capillary.invoke("quit");
        await new Promise(resolve => setTimeout(resolve, 40));
    }
})().catch(error => console.error("probe failure " + error));
'''


def edit(path, source):
    temporary = path.with_name(".new")
    temporary.write_text(source, encoding="utf-8")
    temporary.replace(path)


def probe(root):
    subprocess.run([*CLI, "new", root, "--id", "dev.capillary.liveprobe"], check=True)
    manifest = root / "capillary.json"
    edit(manifest, json.dumps({**json.loads(manifest.read_text()), "packages": ["steps"]}))
    package = root / "steps"
    package.mkdir()
    edit(package / "package.blood", 'Package { name: "steps", caps: [] }')
    version = package / "version.blood"
    edit(version, 'namespace steps\npub fn version() -> str { "a" }\n')
    edit(root / "src/package.blood",
         'Package { name: "app", deps: [Dep { name: "capillary" }, Dep { name: "steps" }] }')
    app = root / "src/main.blood"
    edit(app, SOURCE)
    edit(root / "web/main.js", PROBE)
    log = root / "dev.log"
    with log.open("w") as output:
        child = subprocess.Popen([*CLI, "dev", "--live", root], env=dict(os.environ, CAP_DEV_BACKGROUND="1"),
                                 stdout=output, stderr=subprocess.STDOUT)

    def expect(marker):
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            text = log.read_text()
            if "probe failure" in text or text.count("[main] info live boot") > 1:
                raise RuntimeError("State or renderer reset\n" + text)
            if marker in text:
                return
            if child.poll() is not None:
                break
            time.sleep(0.05)
        raise RuntimeError(f"Missing {marker}\n{log.read_text()}")

    try:
        expect("[main] info version one/a")
        second = SOURCE.replace("one/", "two/")
        edit(app, second)
        expect("[main] info version two/a")
        edit(version, 'namespace steps\npub fn version() -> str { "b" }\n')
        expect("[main] info version two/b")
        edit(app, "namespace app\ninvalid syntax")
        expect("Rebuild failed. Keeping the running app.")
        edit(app, second.replace("Live probe", "Changed").replace("two/", "bad/"))
        expect("Window or app configuration changed.")
        edit(app, second.replace("note:", "renamed:").replace(".note", ".renamed").replace("two/", "bad/"))
        expect("Incompatible Blood state.")
        edit(app, second.replace("two/", "three/"))
        expect("[main] info version three/b")
        if child.wait(timeout=20) or "version bad/" in log.read_text():
            raise RuntimeError(log.read_text())
        print("Live app and package edits, compiler failure, config and state rejection, recovery and quit passed.")
    finally:
        if child.poll() is None:
            child.send_signal(signal.SIGINT)
            child.wait(timeout=15)


if __name__ == "__main__":
    if sys.platform in ("darwin", "linux"):
        with tempfile.TemporaryDirectory(prefix="capillary-live-test-") as temp:
            probe(Path(temp) / "Live Probe")
    else:
        print("Skipping live swap test on this platform.")
