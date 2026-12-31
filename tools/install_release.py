"""Render SDK installers and package manager metadata from a verified source ZIP."""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

import sdk

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / "installers/sdk"
RELEASES = "https://github.com/dgtlss/capillary-sdk/releases/download"


def render(template, destination, version, asset):
    text = template.read_text(encoding="utf-8")
    text = text.replace("@VERSION@", version).replace("@URL@", f"{RELEASES}/v{version}/{asset.name}")
    text = text.replace("@SHA256@", sdk.digest(asset))
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(text.encode("utf-8"))


def windows(archive, version, output, makensis, work):
    with zipfile.ZipFile(archive) as package:
        package.extractall(work)
    source = work / archive.stem
    source.rename(work / "payload")
    for name in ("setup.nsi", "path.ps1"):
        shutil.copyfile(TEMPLATES / name, work / name)
    # Remove only packaged files. Keep projects and other user additions.
    payload = work / "payload"
    with (work / "remove.nsh").open("w", encoding="utf-8") as script:
        for path in sorted(payload.rglob("*"), reverse=True):
            relative = str(path.relative_to(payload)).replace("/", "\\")
            if path.suffix == ".py":
                cache = relative.rsplit("\\", 1)[0] + "\\__pycache__"
                script.write(f'Delete "$INSTDIR\\sdk\\{cache}\\{path.stem}.*.pyc"\n')
                script.write(f'RMDir "$INSTDIR\\sdk\\{cache}"\n')
            command = "RMDir" if path.is_dir() else "Delete"
            script.write(f'{command} "$INSTDIR\\sdk\\{relative}"\n')
        script.write('RMDir "$INSTDIR\\sdk"\n')
    flag = "/" if os.name == "nt" else "-"
    subprocess.run([makensis, flag + "V2", flag + "WX", flag + "DVERSION=" + version,
                    "setup.nsi"], cwd=work, check=True)
    (work / "capillary-sdk.exe").replace(output)


def generate(archive, version, makensis):
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version) or archive.name != f"capillary-sdk-{version}.zip":
        raise ValueError("Expected a source ZIP matching VERSION.")
    checksum = archive.with_suffix(".zip.sha256").read_text(encoding="ascii").split()
    if checksum != [sdk.digest(archive), archive.name]:
        raise ValueError("SDK SHA-256 mismatch.")
    sdk.validate(archive, version)
    output = archive.parent / "installers"
    with tempfile.TemporaryDirectory(dir=archive.parent) as tmp:
        work = Path(tmp)
        release = work / "installers"
        assets = release / "assets"
        assets.mkdir(parents=True)
        render(TEMPLATES / "formula.rb.txt", release / "Formula/capillary.rb", version, archive)
        render(TEMPLATES / "install.sh", assets / "install.sh", version, archive)
        (assets / "install.sh").chmod(0o755)
        setup = assets / f"{archive.stem}-windows-x64.exe"
        windows(archive, version, setup, makensis, work)
        render(TEMPLATES / "install.ps1", assets / "install.ps1", version, setup)
        manifests = release / "manifests/d/Dgtlss/Capillary" / version
        with zipfile.ZipFile(assets / f"capillary-winget-{version}.zip", "w") as bundle:
            for suffix in ("", ".installer", ".locale.en-US"):
                template = TEMPLATES / f"Dgtlss.Capillary{suffix}.yaml"
                path = manifests / template.name
                render(template, path, version, setup)
                bundle.writestr(zipfile.ZipInfo(path.relative_to(release).as_posix()), path.read_bytes())
        files = [archive, archive.with_suffix(".zip.sha256"), *sorted(assets.iterdir())]
        (assets / "SHA256SUMS").write_bytes("".join(
            f"{sdk.digest(path)}  {path.name}\n" for path in files).encode("ascii"))
        if output.exists():
            output.rename(work / "previous")
        release.rename(output)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=ROOT / "build/sdk", help="SDK ZIP directory")
    parser.add_argument("--makensis", default="makensis", help="path to NSIS 3")
    args = parser.parse_args()
    compiler = shutil.which(args.makensis)
    if not compiler:
        parser.error("Install NSIS 3 (brew install makensis) or supply --makensis.")
    version = (ROOT / "VERSION").read_text(encoding="ascii").strip()
    try:
        print(generate(args.directory.resolve() / f"capillary-sdk-{version}.zip",
                       version, Path(compiler).resolve()))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
