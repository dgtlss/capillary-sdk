"""Exercise the real installers and an optional prompt-free two-window smoke build."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import cli


class UserPresence(unittest.TestCase):
    def test_bridge_is_opt_in(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for system in ("macos", "windows", "linux"):
                for mode in ("release", "dev", "smoke"):
                    for enabled in (False, True):
                        with self.subTest(system=system, mode=mode, enabled=enabled), patch.object(cli, "SYSTEM", system):
                            cli.install_bridge(root, mode, presence=enabled)
                            source = (root / "bridge.js").read_text(encoding="utf-8")
                            self.assertEqual("cap.presence.verify" in source, enabled)
                            self.assertEqual("cap.presence.power" in source, enabled)

    @unittest.skipUnless(os.environ.get("CAPILLARY_TEST_PRESENCE") == "1", "requires a graphical session")
    def test_host(self):
        with tempfile.TemporaryDirectory(prefix="capillary-presence-") as folder:
            root = Path(folder).resolve()
            shutil.copytree(ROOT / "tests/desktop", root, dirs_exist_ok=True, ignore=shutil.ignore_patterns(".capillary"))
            config = json.loads((root / "capillary.json").read_text())
            config["desktop"]["powerEvents"] = True
            (root / "capillary.json").write_text(json.dumps(config))
            main = root / "src/main.blood"
            for enabled in (False, True):
                if enabled:
                    main.write_text(main.read_text().replace(".Notifications]", ".Notifications, .UserPresence]"))
                bundle, exe = cli.build(root)
                resources = bundle / ("Contents/Resources" if cli.SYSTEM == "macos" else "resources")
                self.assertEqual("cap.presence.verify" in (resources / "bridge.js").read_text(encoding="utf-8"), enabled)
                if cli.SYSTEM == "macos":
                    libraries = subprocess.check_output(["otool", "-L", exe], text=True)
                    self.assertEqual("LocalAuthentication.framework" in libraries, enabled)
            with (root / "web/main.js").open("a") as page:
                page.write("""
if (capillary.window.id === "panel") {
  const check = promise => promise.then(() => "unexpected", error => error.code);
  Promise.all([check(capillary.presence.available()), check(capillary.presence.verify("Denied"))])
    .then(codes => document.title = codes.join(","));
}
""")
            script = root / "tests/smoke.js"
            script.write_text("""
const presence = capillary.presence;
if (await presence.available() !== false || await presence.verify("No prompt") !== false)
  throw new Error("Smoke builds must never authenticate");
const invalid = await presence.verify("  ").then(() => "unexpected", e => e.code);
if (invalid !== "invalid_argument") throw new Error("Missing validation");
let seen = "";
const off = presence.onPowerChange(event => seen += event);
globalThis.__capillaryDeliver("cap.presence.power", '"suspend"');
off();
globalThis.__capillaryDeliver("cap.presence.power", '"resume"');
if (seen !== "suspend") throw new Error("Wrong power subscription");
for (let i = 0; i < 200; ++i) {
  if (await capillaryTest.read("panel", "title").catch(() => "") === "forbidden,forbidden") return { denied: true };
  await new Promise(resolve => setTimeout(resolve, 20));
}
throw new Error("Expected both presence requests to be denied in the second window");
""")
            cli.run(sys.executable, ROOT / "capillary", "smoke", root)


if __name__ == "__main__":
    unittest.main()
