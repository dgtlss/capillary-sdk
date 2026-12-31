"""Time real webview updates and test dev errors, reload, restart and shutdown."""
import json
import os
import signal
import statistics
import subprocess
import tempfile
import time
import sys
from pathlib import Path

CLI = [sys.executable, "-X", "utf8", Path(__file__).resolve().parents[1] / "capillary"]

SOURCE = r'''namespace app

@derive(Copy)
pub struct State { count: u64 = 0 }
pub fn start() -> State { State {} }
pub fn configure() -> capillary.App {
    capillary.App { windows: [capillary.Window { title: "Dev probe", commands: ["record"] }] }
}
pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply
    needs { std.sys.Fs } fails { std.json.Bad } {
    if req.kind == .Invoke {
        let version = req.decode<str>()?
        state.count += steps.amount()
        let result = "$version/${state.count}"
        if state.count == 9 { ui.quit() }
        std.sys.Fs.write_atomic(OUTPUT, result) ?? return capillary.error("io", "Test output failed.")
    }
    capillary.empty()
}
'''

PROBE = r'''
let updates = 0, faults = 0;
const overlay = '[aria-label="Capillary development error"]';
new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
        if (node.matches?.(overlay)) console.info("overlay", ++faults);
    }
}).observe(document.documentElement, {childList: true});
new MutationObserver(records => {
    if (records.some(record => [...record.removedNodes].some(node => node.tagName === "LINK"))) {
        const value = getComputedStyle(document.body).getPropertyValue("--probe").trim();
        console.info("style", value, updates);
    }
}).observe(document.head, {childList: true});
capillary.hot.accept("./part.mjs", next => {
    if (document.querySelector(overlay)) throw Error("Uncleared overlay");
    console.info("module", next.value, ++updates);
});
console.info("boot", 1);
capillary.invoke("record", "first");
throw Error("initial fault");
'''


def main():
    with tempfile.TemporaryDirectory(prefix="capillary-dev-test-") as temp:
        root = Path(temp) / "Dev Probe"
        subprocess.run([*CLI, "new", root, "--id", "dev.capillary.devprobe"], check=True)
        manifest = root / "capillary.json"
        manifest.write_text(json.dumps({**json.loads(manifest.read_text()), "packages": ["lib/steps"]}))
        lib = root / "lib/steps"
        lib.mkdir(parents=True)
        (lib / "package.blood").write_text('Package { name: "steps", caps: [] }')
        step = lib / "step.blood"
        step.write_text('namespace steps\npub fn amount() -> u64 { 1 }\n')
        (root / "src/package.blood").write_text(
            'Package { name: "app", deps: [Dep { name: "capillary" }, Dep { name: "steps" }] }')
        web = root / "web"
        log = root / "result"
        app = root / "src/main.blood"
        app.write_text(SOURCE.replace("OUTPUT", json.dumps(str(log))))
        script = web / "main.js"
        script.write_text(PROBE)
        module = web / "part.mjs"
        module.write_text("export const value = 0;")
        errors = root / "dev.log"
        with errors.open("w") as output:
            child = subprocess.Popen([*CLI, "dev", root], env=dict(os.environ, CAP_DEV_BACKGROUND="1"), stderr=output)

        def expect(message):
            deadline = time.monotonic() + 75
            while time.monotonic() < deadline:
                try:
                    current = log.read_text()
                except FileNotFoundError:
                    current = None
                except PermissionError:
                    # Windows can deny a read while Blood atomically replaces
                    # the result. Retry within the existing deadline.
                    if os.name != "nt":
                        raise
                    time.sleep(0.05)
                    continue
                if current == message:
                    return
                if child.poll() is not None:
                    raise RuntimeError(f"Dev app quit with status {child.returncode}\n{errors.read_text()}")
                time.sleep(0.05)
            raise RuntimeError(f"Expected {message}, received {log.read_text() if log.exists() else 'no result'}\n"
                               + errors.read_text())

        def wait_console(marker):
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline and child.poll() is None:
                output = errors.read_text()
                # The first module edit needs a loaded page. Linux reloads
                # the full page for edits delivered before load-finished.
                if "[main] info " + marker in output and (sys.platform != "linux" or "Capillary ready: main" in output):
                    return
                time.sleep(0.002)
            raise RuntimeError(f"Missing {marker} from the webview\n" + errors.read_text())

        def edit(path, source, marker):
            start = time.monotonic()
            staged = web / ".edit"
            staged.write_text(source)
            staged.replace(path)
            wait_console(marker)
            return 1000 * (time.monotonic() - start)

        try:
            expect("first/1")
            wait_console("overlay 1")
            modules, styles = [], []
            for i in range(1, 6):
                modules.append(edit(module, f"export const value = {i};", f"module {i} {i}"))
                styles.append(edit(web / "style.css", f"body {{ --probe: {i} }}", f"style {i} {i}"))
            for label, samples in (("JavaScript", modules), ("CSS", styles)):
                print(f"{label} save to webview console, {len(samples)} edits, "
                      f"median {statistics.median(samples):.1f} ms, max {max(samples):.1f} ms")
            edit(module, "export const value = ;", "overlay 2")
            edit(module, "export const value = 6;", "module 6 6")
            page = web / "index.html"
            page.rename(web / "held.html")
            wait_console("overlay 3")
            script.write_text('capillary.invoke("record", "restored");')
            (web / "held.html").rename(page)
            expect("restored/2")
            script.write_text('capillary.invoke("record", "reloaded");')
            expect("reloaded/3")
            console = errors.read_text()
            if not all(marker in console for marker in ("[main] info boot 1", "[main] uncaught", "initial fault",
                                                         "Hot update failed", "Rebuild failed.")):
                raise RuntimeError("Missing renderer or rebuild diagnostics:\n" + console)
            app.write_text(app.read_text().replace("count: u64 = 0", "count: u64 = 6"))
            expect("reloaded/7")
            step.write_text('namespace steps\npub fn amount() -> u64 { 3 }\n')
            expect("reloaded/9")
            if child.wait(timeout=12) != 0:
                raise RuntimeError("Development host failed to shut down cleanly")
            print("Web reload preserved state. App and library edits relaunched the app.")
        finally:
            if child.poll() is None:
                if os.name == "nt":
                    child.terminate()
                else:
                    child.send_signal(signal.SIGINT)
                child.wait(timeout=12)


if __name__ == "__main__":
    main()
