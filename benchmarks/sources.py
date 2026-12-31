#!/usr/bin/env python3
"""Export the three Ledger projects as reproducible, standalone source ZIPs."""
import argparse
from pathlib import Path
import tempfile
import zipfile

import compare


# Only export inputs used in a clean build. Never package a local profile,
# compiled app, toolchain or other files left in a developer's project.
COMMON = ("web/index.html", "web/style.css", "web/main.js", "web/queries.js")
SOURCES = {
    "capillary": ("capillary.json", "src/main.blood", "src/package.blood"),
    "electron": ("package.json", "main.js", "preload.js"),
    "tauri": tuple("src-tauri/" + name for name in (
        "Cargo.toml", "Cargo.lock", "build.rs", "tauri.conf.json",
        "src/main.rs", "capabilities/default.json", "icons/icon.png")),
}


def instructions(app):
    sdk = (compare.ROOT / "VERSION").read_text().strip()
    requirements, commands, bundle = {
        "capillary": (f"Capillary SDK {sdk} and Blood 0.0.26 on PATH",
                      'capillary build app', "app/.capillary/release/Counter.app"),
        "electron": ("Node 22.12+ with npm", f"""npm ci --ignore-scripts --no-audit --no-fund
node_modules/.bin/electron-packager app Counter --electron-version={compare.ELECTRON} --app-bundle-id=dev.capillary.comparison.electron --overwrite --out=output""",
                     "output/Counter-darwin-arm64/Counter.app"),
        "tauri": ("Node 22.12+ with npm and stable Rust with Cargo",
                  """npm ci --ignore-scripts --no-audit --no-fund
(cd app && ../node_modules/.bin/tauri build --ci --bundles app -- --locked)""",
                  "app/src-tauri/target/release/bundle/macos/Counter.app"),
    }[app]
    return f"""# Million-row Ledger for {app.capitalize()}

Build on Apple Silicon macOS with Xcode Command Line Tools, {requirements}.
Use a fresh directory. Run these commands from the folder containing this README.

```sh
{commands}
open -n "{bundle}"
```

The bundle keeps the benchmark's original Counter name. It opens Ledger, generates
one million transactions in memory and automatically verifies the reads and sums.
The renderer displays the row count or an error. Close the window when done.
Only source, build inputs and the generated test cases are included.
The locked package managers fetch dependencies during the build where required.

For the SDK and the full timed comparison, including the independent oracle, see
https://github.com/dgtlss/capillary-sdk/tree/v{sdk}/benchmarks
"""


def export(destination):
    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        compare.fixtures(root, compare.APPS, "ledger")
        for app in compare.APPS:
            name = app + "-ledger"
            files = {"README.md": instructions(app).encode(), "LICENSE": (compare.ROOT / "LICENSE").read_bytes()}
            if app != "capillary":
                for lock in ("package.json", "package-lock.json"):
                    files[lock] = (compare.HERE / lock).read_bytes()
            for source in COMMON + SOURCES[app]:
                files["app/" + source] = (root / app / source).read_bytes()
            with zipfile.ZipFile(destination / (name + ".zip"), "w") as archive:
                for path, data in sorted(files.items()):
                    entry = zipfile.ZipInfo(name + "/" + path)
                    entry.create_system = 3
                    entry.external_attr = 0o100644 << 16
                    archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=compare.ROOT / "build/performance")
    export(parser.parse_args().output)
