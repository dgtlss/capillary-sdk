"""Toolchain bootstrap and the opt-in Vite build for capillary dev."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

import cli
import sdk

# Release digests are part of the SDK. Never trust a checksum from a download.
BLOOD = {
    "macos-arm64": "d057a989731a975d68da322a5cee546b72dff5a0553ae9a7df0bf3cdbe2bf028",
    "linux-x86_64": "48d8559540831112ae35d5699db990eec5176566eee8e3ac29505fd34e62c1e6",
    "linux-arm64": "5dfb7513c951b806aa32caf6c2bfedefd07e509571634624f5f27062ad219870",
    "windows-x86_64": "99ce754484151e748bb0a02d67c5e2889c25ba56f1b1a805a28bc4d96d3f3cbb",
}
NODE_VERSION = "24.24.0"
NODE = {
    "darwin-arm64": "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
    "linux-x64": "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
    "linux-arm64": "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8",
    "win-x64": "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
}


def target():
    arch = platform.machine().lower()
    arch = {"amd64": "x86_64", "x64": "x86_64", "aarch64": "arm64"}.get(arch, arch)
    return f"{cli.SYSTEM}-{arch}"


def cache():
    default = (Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Capillary/Cache"
               if cli.SYSTEM == "windows" else Path.home() / ".cache/capillary")
    return Path(os.environ.get("CAPILLARY_CACHE") or default).resolve() / "toolchains"


def cached_blood():
    binary = "bin/blood.exe" if cli.SYSTEM == "windows" else "blood"
    return cache() / f"blood-{cli.BLOOD_VERSION}-{target()}" / binary


def extract(archive, folder):
    # Python 3.9 has no tar extraction filter. Write regular files ourselves,
    # skipping Node's command symlinks (invoke npm-cli.js with node directly).
    if cli.SYSTEM == "windows":
        with zipfile.ZipFile(archive) as package:
            package.extractall(folder)
        return
    with tarfile.open(archive, "r:gz") as package:
        for member in package:
            if not member.isfile():
                continue
            path = folder / member.name
            if Path(member.name).is_absolute() or ".." in Path(member.name).parts:
                raise cli.Problem("Invalid toolchain archive path.")
            path.parent.mkdir(parents=True, exist_ok=True)
            with package.extractfile(member) as source, path.open("xb") as output:
                shutil.copyfileobj(source, output)
            path.chmod(0o755 if member.mode & 0o111 else 0o644)


def install(name, base, digest, binary, *, nested=False):
    destination = cache() / name
    if (destination / binary).is_file():
        return destination
    if not digest:
        raise cli.Problem(f"No verified download for {name}. Install the toolchain manually.")
    extension = ".zip" if cli.SYSTEM == "windows" else ".tar.gz"
    url = f"{base}/{name}{extension}"
    print(f"Installing {name} in {destination} (SHA-256 verified before extraction)…", flush=True)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        archive = Path(tmp) / "download"
        try:
            with urllib.request.urlopen(url, timeout=60) as response, archive.open("wb") as output:
                shutil.copyfileobj(response, output)
        except OSError as error:
            raise cli.Problem(f"Could not download {url}. Check your connection or install manually. {error}") from error
        if sdk.digest(archive) != digest:
            raise cli.Problem(f"SHA-256 mismatch for {name}. Download discarded. Check the SDK release.")
        folder = Path(tmp) / "payload"
        folder.mkdir()
        extract(archive, folder)
        if nested:
            folder = folder / name
        if not (folder / binary).is_file():
            raise cli.Problem(f"Missing {binary} in the verified {name} archive.")
        try:
            folder.rename(destination)
        except OSError:
            # Another dev process may have installed the same version.
            if not (destination / binary).is_file():
                raise
    return destination


def compiler(auto_install):
    try:
        binary = cli.blood()
    except cli.Problem:
        if os.environ.get("BLOOD") or not auto_install:
            raise
        version = cli.BLOOD_VERSION
        install(f"blood-{version}-{target()}", f"https://github.com/anomalyco/blood/releases/download/v{version}",
                BLOOD.get(target()), "bin/blood.exe" if cli.SYSTEM == "windows" else "blood")
        binary = str(cached_blood())
    version = cli.run(binary, "--version", cwd=cli.ROOT, capture=True).strip()
    if version.split()[:2] != ["blood", cli.BLOOD_VERSION]:
        raise cli.Problem(f"Expected Blood {cli.BLOOD_VERSION}, found {version} at {binary}. "
                          "Set BLOOD to the matching executable or run blood toolchain list.")
    return binary


def node_tools(auto_install):
    node, npm = shutil.which("node"), shutil.which("npm")
    if node and npm:
        version = cli.run(node, "--version", capture=True)
        match = re.match(r"v(\d+)\.(\d+)\.", version)
        if match and tuple(map(int, match.groups())) >= (22, 12):
            return node, [npm]
    platform_id = target().replace("macos", "darwin").replace("windows", "win").replace("x86_64", "x64")
    name = f"node-v{NODE_VERSION}-{platform_id}"
    binary = "node.exe" if cli.SYSTEM == "windows" else "bin/node"
    if not auto_install and not (cache() / name / binary).is_file():
        raise cli.Problem("Install Node.js 22.12+ with npm or rerun dev without --no-install.")
    root = install(name, f"https://nodejs.org/dist/v{NODE_VERSION}", NODE.get(platform_id), binary, nested=True)
    lib = root if cli.SYSTEM == "windows" else root / "lib"
    return root / binary, [root / binary, lib / "node_modules/npm/bin/npm-cli.js"]


def settings(project):
    file = cli.local(project, "capillary.dev.json")
    if not file.exists():
        return {}
    try:
        options = json.loads(file.read_text(encoding="utf-8"))
    except ValueError as error:
        raise cli.Problem(f"{file}: {error}") from error
    if not isinstance(options, dict) or any(k not in ("live", "vite") or type(v) is not bool
                                           for k, v in options.items()):
        raise cli.Problem(f"{file} accepts only boolean 'live' and 'vite' settings.")
    return options


def frontend_inputs(project):
    return cli.stamp(*(project / path for path in ("ui", "vite.config.js", "capillary-vite.js", "package.json",
                                                    "package-lock.json", "capillary.json", "capillary.lock")))


def dependencies(project, npm, auto_install):
    vite = cli.local(project, "node_modules/vite/bin/vite.js")
    if not auto_install:
        if not vite.is_file():
            raise cli.Problem("Missing Vite. Run npm ci --ignore-scripts or rerun dev without --no-install.")
        return vite
    manifest = cli.local(project, "package.json")
    lock = cli.local(project, "package-lock.json")
    if not manifest.is_file() or not lock.is_file():
        raise cli.Problem("Restore package.json and package-lock.json before starting Vite.")
    digest = hashlib.sha256(manifest.read_bytes() + b"\0" + lock.read_bytes()).hexdigest()
    marker = cli.local(project, "node_modules/.capillary-lock")
    if vite.is_file() and marker.is_file() and marker.read_bytes() == digest.encode("ascii"):
        return vite
    try:
        data = json.loads(lock.read_text(encoding="utf-8"))
    except ValueError as error:
        raise cli.Problem(f"{lock}: {error}") from error
    packages = data.get("packages") if isinstance(data, dict) else None
    if not isinstance(packages, dict) or "node_modules/vite" not in packages or any(
            name and (not isinstance(entry, dict)
                      or not re.fullmatch(r"sha512-[A-Za-z0-9+/]{86}==", str(entry.get("integrity")))
                      or not str(entry.get("resolved")).startswith("https://registry.npmjs.org/"))
            for name, entry in packages.items()):
        raise cli.Problem("Automatic npm ci requires SHA-512 integrity and registry.npmjs.org URLs. "
                          "Review the lockfile or manage dependencies yourself with --no-install.")
    print("Installing locked frontend dependencies (npm ci --ignore-scripts)…", flush=True)
    try:
        cli.run(*npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--include=dev", cwd=project)
    except subprocess.CalledProcessError as error:
        raise cli.Problem("npm ci failed. Check the connection and that package-lock.json matches package.json.") from error
    if not vite.is_file():
        raise cli.Problem("Missing Vite after npm ci. Check devDependencies in package.json.")
    marker.write_text(digest, encoding="ascii")
    return vite


def build_frontend(project, web, auto_install):
    if web != project / "web":
        raise cli.Problem("Managed Vite builds require frontend 'web'. Use dev --no-vite for a custom build.")
    with cli.locked(project) as output, tempfile.TemporaryDirectory(dir=output) as tmp:
        node, npm = node_tools(auto_install)
        vite = dependencies(project, npm, auto_install)
        staged = Path(tmp) / "web"
        try:
            messages = cli.run(node, vite, "build", "--outDir", staged, "--emptyOutDir", "--logLevel", "warn",
                               cwd=project, env=dict(os.environ, CAPILLARY_VITE_DEV="1", NO_COLOR="1"),
                               capture=True, stderr=subprocess.STDOUT, errors="replace")
            if messages:
                print(messages.rstrip(), file=sys.stderr)
        except subprocess.CalledProcessError as error:
            detail = re.split(r"\n\s+at ", error.output or "", maxsplit=1)[0].strip()
            raise cli.Problem("Vite build failed. Fix ui/ or vite.config.js and save again.\n" + detail[:7000]) from error
        if not (staged / "index.html").is_file():
            raise cli.Problem("Vite did not emit index.html. Check ui/index.html and vite.config.js.")
        # Keep unchanged files' timestamps so a CSS-only update leaves the DOM intact.
        web.mkdir(exist_ok=True)
        cli.sync_sources(staged, web)
