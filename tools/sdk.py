"""Build the offline reference and a reproducible, portable source SDK."""
import hashlib
from io import BytesIO
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import zipfile
import zlib

import ui_kit

ROOT = Path(__file__).resolve().parents[1]
# Only these files follow the SDK version. App manifests, dependency versions
# and historical measurements have their own independent release histories.
VERSION_FIELDS = {
    "VERSION": "{}\n",
    "README.md": "# Capillary {}\n",
    "vscode/package.json": '"version": "{}"',
    "studio/capillary.json": '"version": "{}"',
    "docs/developer-tools.md": "capillary-{}.vsix",
    "docs/installation.md": "{}",
    "docs/sdk.md": "capillary-sdk-{}",
    **{path + "/package.blood": 'version: "{}"' for path in (
        "core", "bridge", "engine/dataset", "engine/scene", "engine/search",
        "studio/src", "tools/inspect")},
}
DIRECTORIES = {
    "benchmarks", "bridge", "core", "data", "engine", "services", "docs", "examples", "installers", "native", "netkit",
    "registry", "renderer", "server", "site", "studio", "templates", "tests", "tools",
    "ui", "vscode",
}
FILES = {"CONTRIBUTING.md", "SECURITY.md", "THIRD_PARTY_NOTICES.md", ".github/workflows/desktop.yml",
         ".github/workflows/windows.yml", "README.md", "VERSION", "LICENSE", "LICENSE.md", "LICENSE.txt", "capillary",
         "capillary.cmd", "workspace.blood", "vscode/.vscodeignore", "vscode/LICENSE", ".github/workflows/performance.yml", "benchmarks/tauri/src-tauri/Cargo.lock"}
EXTENSIONS = set("""
blood c cjs cmd cpp cc mm bin swift css go h hpp html inl js json jsx m manifest md mjs mod nsi png ps1
py rs sh sql sum svelte toml svg ts tsx txt vue webp yaml yml
""".split())
# The public 1.3.1 ZIP predates the expanded UI kit. Keep its complete
# verification baseline while requiring every advertised component in new builds.
REQUIRED_1_3_1 = {
    "docs/ui.md",
    "tools/deploy.py", "tools/deploy_linux.py", "tools/deploy-workflow.yml", "server/deployments.py",
    "tools/onboarding.py", "tools/ui_kit.py", "tools/tasks.py", "renderer/tasks.js", "renderer/tasks.d.ts",
    "native/tasks.h", "native/tasks.blood", "tools/plugin_live.py", "tools/plugin_scan.py",
    "registry/retired.json", "registry/publishers.json", "registry/signers.txt",
    *{f"ui/{component}.{ext}" for component in ("ui", "data-grid", "command-palette", "sidebar",
      "code-editor", "chart", "file-explorer", "window-chrome", "form") for ext in ("css", "js", "d.ts")},
    *{f"ui/{framework}.{ext}" for framework in ("react", "vue", "solid", "svelte") for ext in ("js", "d.ts")},
    "tools/plugin_spec.py", "tools/plugin_registry.py", "tools/plugin_build.py", "tools/plugin_install.py",
    "tools/plugin_author.py", "templates/capillary-vite.js", "registry/catalog.json", "registry/advisories.json", "studio/plugin_directory.py",
    "studio/web/plugins.js", "studio/web/plugins.css", "docs/plugin-manager.md", "docs/plugin-authoring.md",
    "examples/database/web/sample.sql", "examples/database/web/reader.py", "tools/guidance.py", "vscode/icon.png", "vscode/LICENSE", "registry/index.json",
    "examples/editor/capillary.json", "examples/database/capillary.json", "examples/native/capillary.json",
    "templates/solid/capillary.json", "studio/profiler.py", "tools/migrate_tauri.py", "server/meter.py",
    "tools/install_release.py", "benchmarks/check_ledger.py", "benchmarks/sources.py",
    *VERSION_FIELDS, "docs/releases.md", "LICENSE", "THIRD_PARTY_NOTICES.md",
    "renderer/grid.js", "renderer/grid.css", "renderer/grid.d.ts", "renderer/application.js", "renderer/application.d.ts",
    "tools/state.py", "core/state.blood", "docs/grid.md", "docs/startup.md", "docs/roadmap-5.md",
    "engine/dataset/parallel.blood", "examples/torrent/src/main.blood", "examples/torrent/src/view.blood",
    "examples/torrent/src/csv.blood", "examples/torrent/src/sqlite.blood", "examples/torrent/web/main.js",
    "README.md", "capillary", "capillary.cmd", "tools/cli.py", "tools/sdk.py",
    "workspace.blood", "core/package.blood", "bridge/abi.blood", "renderer/bridge.js",
    "docs/sdk.md", "site/generate.py", "site/docs.js", "site/docs.css", "site/page.html",
    "site/mark.svg", "templates/basic/capillary.json", "examples/ink/capillary.json", "tests/driver.js",
    "netkit/main.go", "netkit/go.mod", "benchmarks/compare.py", "tools/network.py", "tools/migrate.py",
    "tools/compute.py", "tools/plain.py", "tools/buffers.py", "tools/servicekit.py", "services/main.m",
    "native/plain/windows.cpp", "native/plain/macos.m", "native/plain/linux.cpp", "native/compute.c", "native/buffer.c",
    "engine/dataset/table.blood", "engine/search/search.blood", "engine/scene/scene.blood", "netkit/helper/main.go",
    "engine/dataset/scan.blood", "tools/scalars.py", "bridge/scalars.inl",
    "docs/roadmap-4-1.md", "docs/roadmap-4.md", "examples/dataset/src/main.blood", "examples/trace/src/reader.blood",
    "tools/live_blood.py", "examples/pulse/capillary.json", "examples/pulse/src/main.blood",
}

REQUIRED_1_4 = REQUIRED_1_3_1 | {
    "ui/design.js", "ui/design.d.ts", "docs/ui-components.md",
    *{f"ui/{name}.{ext}" for name in ("field", *ui_kit.COMPONENTS) for ext in ("css", "js", "d.ts")},
    *{f"ui/examples/{name}.json" for name in ("layout", "overlays", "desktop", "values", "native",
                                             "data", "navigation", "feedback", "entry", "utilities", "terminal")},
    *{"ui/" + path for path in ui_kit.icons().values()},
}


REQUIRED = REQUIRED_1_4 | {
    "tools/security.py", "tools/security_report.py", "tools/security-workflow.yml",
    "registry/community/capillary/oauth/1.0.0/renderer/flow.js", "examples/security-auth/opener/main.go",
    "examples/security-auth/server/broker.mjs", "examples/security-auth/README.md",
    "tools/warden.py", "tools/advisor.py", "tools/sbom.py", "studio/security_centre.py",
    "studio/web/security.js", "studio/web/security.css", "renderer/presence.js", "native/windows/presence.hpp",
    *{f"docs/{name}.md" for name in ("security", "warden", "advisor", "security-centre", "user-presence", "security-auth")},
    *{f"registry/community/capillary/{name}/1.0.0/{file}"
      for name in ("app-lock", "audit-log", "biometrics", "oauth", "passkeys", "permissions", "privacy",
                   "redact", "sbom", "secure-clipboard", "vault")
      for file in ("plugin.json", "renderer/index.js", "renderer/index.d.ts", "README.md", "LICENSE")},
}


def commands(commands):
    docs = commands.add_parser("docs", help="build the offline documentation")
    docs.add_subparsers(required=True).add_parser("build").set_defaults(sdk_action=build_docs)
    sdk = commands.add_parser("sdk", help="package or check a portable Capillary SDK")
    actions = sdk.add_subparsers(required=True)
    bump = actions.add_parser("bump", help="advance the SDK version in this checkout")
    bump.add_argument("part", choices=("patch", "minor", "major"))
    bump.set_defaults(sdk_action=bump_sdk)
    package = actions.add_parser("package", help="package SDK sources from the Git index")
    package.add_argument("--output", type=Path, default=ROOT / "build/sdk", help="destination directory")
    package.set_defaults(sdk_action=pack)
    verify = actions.add_parser("verify", help="check a ZIP against a digest and validate its contents")
    verify.add_argument("archive", type=Path)
    verify.add_argument("--sha256", help="trusted SHA-256 (defaults to the adjacent .zip.sha256)")
    verify.set_defaults(sdk_action=check)


def bump_sdk(args):
    import cli
    import distribution

    current = cli.VERSION
    version = distribution.next_version(current, args.part)
    changes = {}
    for name, pattern in VERSION_FIELDS.items():
        path = ROOT / name
        data = path.read_bytes()
        field = pattern.format(current).encode()
        if field not in data:
            raise ValueError(f"Expected SDK version {current} in {name}. No files changed.")
        changes[path] = data.replace(field, pattern.format(version).encode())
    for path, data in changes.items():
        path.write_bytes(data)
    print(f"Capillary {version} (v{version})")


def build_docs(args):
    import cli

    subprocess.run([sys.executable, ROOT / "site/generate.py", cli.VERSION], check=True)


def source_path(name):
    if name in FILES:
        return True
    parts = name.split("/")
    license_file = (len(parts) == 6 and parts[:2] == ["registry", "community"] and parts[-1] == "LICENSE")
    return (parts[0] in DIRECTORIES and (Path(name).suffix[1:] in EXTENSIONS or license_file)
            and not name.startswith("benchmarks/tauri/src-tauri/gen/")
            and all(re.fullmatch(r"[a-zA-Z0-9_@+-][a-zA-Z0-9_.@+-]*", part)
                    and not part.endswith(".") and part not in ("node_modules", "__pycache__", "build", "target", "dist")
                    for part in parts))


def indexed_sources(root):
    """Read Git blobs directly. Never follow a filesystem link or include an unstaged edit."""
    def git(*args, data=None):
        return subprocess.run(["git", *args], input=data, stdout=subprocess.PIPE,
                              check=True, cwd=root).stdout

    entries = []
    for record in git("ls-files", "--stage", "-z").split(b"\0"):
        if not record:
            continue
        meta, name = record.decode().split("\t", 1)
        mode, oid, stage = meta.split()
        if not source_path(name):
            continue
        if stage != "0" or mode not in ("100644", "100755"):
            raise ValueError(f"Expected a resolved, regular SDK source file: {name}")
        entries.append((name, mode, oid))
    blobs = BytesIO(git("cat-file", "--batch", data="".join(f"{oid}\n" for _, _, oid in entries).encode()))
    for name, mode, oid in entries:
        actual, kind, size = blobs.readline().decode().split()
        if actual != oid or kind != "blob":
            raise ValueError(f"Missing SDK source: {name}")
        data = blobs.read(int(size))
        if blobs.read(1) != b"\n":
            raise ValueError(f"Truncated SDK source: {name}")
        if name.endswith(".cmd"):
            data = data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        yield name, int(mode, 8), data


def validate(path, version, *, building=False):
    prefix = f"capillary-sdk-{version}/"
    seen = set()
    try:
        with zipfile.ZipFile(path) as archive:
            total = 0
            for item in archive.infolist():
                name = item.filename.removeprefix(prefix)
                mode = item.external_attr >> 16
                total += item.file_size
                if (not item.filename.startswith(prefix) or not source_path(name)
                        or item.orig_filename != item.filename or name.lower() in seen
                        or not stat.S_ISREG(mode) or item.flag_bits & 1
                        or item.compress_type != zipfile.ZIP_DEFLATED or total > 128 * 1024 * 1024):
                    raise ValueError(f"Unexpected SDK archive entry: {item.filename}")
                if name == "capillary" and not mode & stat.S_IXUSR:
                    raise ValueError("The SDK launcher must be executable.")
                seen.add(name.lower())
            files = {entry[len(prefix):] for entry in archive.namelist()}
            required = REQUIRED
            if not building:
                previous = {"1.3.1": REQUIRED_1_3_1, "1.4.0": REQUIRED_1_4}.get(version)
                if previous and files.isdisjoint(REQUIRED - previous):
                    required = previous
            missing = required - files
            if missing:
                raise ValueError("Missing SDK sources: " + ", ".join(sorted(missing)))
            if archive.testzip():
                raise ValueError("Corrupt SDK archive.")
            for name, pattern in VERSION_FIELDS.items():
                if pattern.format(version).encode() not in archive.read(prefix + name):
                    raise ValueError(f"Expected Capillary {version} in {name}. Check staged changes.")
    except (zipfile.BadZipFile, zlib.error) as error:
        raise ValueError(f"Invalid SDK archive: {error}") from error


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def package(root, destination, version):
    stem = f"capillary-sdk-{version}"
    destination.mkdir(exist_ok=True, parents=True)
    path = destination / f"{stem}.zip"
    with tempfile.TemporaryDirectory(dir=destination) as tmp:
        output = Path(tmp) / path.name
        with zipfile.ZipFile(output, "w") as archive:
            for name, mode, data in indexed_sources(root):
                item = zipfile.ZipInfo(f"{stem}/{name}")
                item.create_system = 3
                item.external_attr = mode << 16
                archive.writestr(item, data, compress_type=zipfile.ZIP_DEFLATED)
        validate(output, version, building=True)
        checksum = Path(tmp) / f"{path.name}.sha256"
        checksum.write_bytes(f"{digest(output)}  {path.name}\n".encode())
        output.replace(path)
        checksum.replace(destination / checksum.name)
    return path


def pack(args):
    import cli

    path = package(ROOT, args.output, cli.VERSION)
    print(f"{path}\n{path}.sha256")


def check(args):
    import cli

    expected = args.sha256
    if expected is None:
        fields = Path(str(args.archive) + ".sha256").read_text(encoding="ascii").split()
        if len(fields) != 2 or fields[1] != args.archive.name:
            raise ValueError("Expected a SHA-256 file for this archive.")
        expected = fields[0]
    if not re.fullmatch(r"[a-fA-F0-9]{64}", expected) or digest(args.archive) != expected.lower():
        raise ValueError("SDK SHA-256 mismatch.")
    validate(args.archive, cli.VERSION)
    print(f"Verified Capillary {cli.VERSION} SDK · SHA-256 {expected.lower()}")
