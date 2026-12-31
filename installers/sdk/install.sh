#!/bin/sh
# The release builder pins the SDK archive and its SHA-256 below.
install_capillary() {
  command -v python3 >/dev/null || { echo "Install Python 3.9+ first." >&2; return 1; }
  python3 - "$@" <<'PY'
import sys

if sys.version_info < (3, 9):
    sys.exit("Install Python 3.9+ first.")

import argparse
import hashlib
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile

version = "@VERSION@"
digest = "@SHA256@"
url = "@URL@"
parser = argparse.ArgumentParser(prog="install.sh")
parser.add_argument("--prefix", type=Path, default=Path.home() / ".local")
actions = parser.add_mutually_exclusive_group()
actions.add_argument("--archive", type=Path, help="use a local copy of the release ZIP")
actions.add_argument("--uninstall", action="store_true")
args = parser.parse_args()
prefix = args.prefix.expanduser().resolve()
sdk = prefix / "lib/capillary-sdk"
link = prefix / "bin/capillary"
target = sdk / "capillary"
marker = ".capillary-install"
owner = "Capillary user installation\n"


def install():
    if link.is_symlink():
        if os.readlink(link) != str(target):
            sys.exit(f"Refusing to replace another launcher at {link}")
    elif link.exists():
        sys.exit(f"Refusing to replace {link}")
    if sdk.is_symlink() or (sdk.exists() and not (
            (sdk / marker).is_file() and (sdk / marker).read_text() == owner)):
        sys.exit(f"Refusing to modify an unmanaged SDK at {sdk}")
    if args.uninstall:
        if link.is_symlink():
            link.unlink()
        if sdk.exists():
            shutil.rmtree(sdk)
        print(f"Removed Capillary from {prefix}")
        return

    sdk.parent.mkdir(parents=True, exist_ok=True)
    link.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=sdk.parent) as work:
        stage = Path(work)
        archive = stage / "sdk.zip"
        if args.archive:
            shutil.copyfile(args.archive, archive)
        else:
            with urllib.request.urlopen(url, timeout=60) as response, archive.open("wb") as output:
                shutil.copyfileobj(response, output)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            sys.exit("Capillary SDK SHA-256 mismatch. Installation stopped.")
        # The release builder validates all paths and modes before pinning the hash.
        with zipfile.ZipFile(archive) as package:
            for entry in package.infolist():
                path = Path(package.extract(entry, stage))
                path.chmod(0o755 if entry.external_attr >> 16 & 0o111 else 0o644)
        source = stage / f"capillary-sdk-{version}"
        (source / marker).write_text(owner)
        subprocess.run([source / "capillary", "--version"], check=True)
        previous = stage / "previous"
        if sdk.exists():
            sdk.rename(previous)
        try:
            source.rename(sdk)
            if not link.is_symlink():
                link.symlink_to(target)
        except BaseException:
            if sdk.exists() and not source.exists():
                sdk.rename(source)
            if previous.exists():
                previous.rename(sdk)
            raise

    print(f"Installed {link}")
    if shutil.which("capillary") != str(link):
        print(f'Run this in your shell to use capillary by name.\nexport PATH={shlex.quote(str(link.parent))}:"$PATH"')


try:
    install()
except (OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
    sys.exit(f"Capillary installation failed. {error}")
PY
}
install_capillary "$@"
