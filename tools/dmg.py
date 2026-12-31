"""Build a drag-to-Applications disk image from a finished Capillary Mac bundle."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import signing


def finder_settings(bundle, background):
    # Finder uses points. The base artwork supplies the 1x size, and dmgbuild
    # combines an adjacent @2x file into the same logical canvas.
    width, height = 640, 280
    if background:
        info = subprocess.check_output(["/usr/bin/sips", "-g", "pixelWidth", "-g", "pixelHeight",
                                        background], text=True)
        dimensions = dict(line.strip().split(": ", 1) for line in info.splitlines() if ": " in line)
        width = int(dimensions.get("pixelWidth", 0))
        height = int(dimensions.get("pixelHeight", 0))
        if width <= 0 or height <= 0:
            raise ValueError("Could not read the Finder background dimensions.")
    left, centre = round(width * 0.2375), round(height * 0.425)
    scale = min(width / 640, height / 280)
    return {
        "window_rect": ((180, 140), (width, height)),
        "icon_locations": {bundle.name: (left, centre), "Applications": (width - left, centre)},
        "icon_size": max(16, min(128, round(112 * scale))),
        "text_size": max(10, min(16, round(14 * scale))),
    }


def require_builder():
    # Allow a dedicated per-user install without changing other Python tools.
    packages = Path.home() / ".local/share/capillary/dmgbuild"
    if packages.is_dir() and str(packages) not in sys.path:
        sys.path.append(str(packages))
    try:
        from dmgbuild import build_dmg
        from dmgbuild.core import DMGError
    except ImportError as error:
        raise ValueError("Install dmgbuild in the packaging environment with "
                         "python3 -m pip install --target ~/.local/share/capillary/dmgbuild dmgbuild==1.6.5") from error

    return build_dmg, DMGError


def layout(bundle, image, background):
    build_dmg, DMGError = require_builder()
    icon = bundle / "Contents/Resources/App.icns"
    settings = {
        "format": "UDZO",
        "files": [str(bundle)],
        "symlinks": {"Applications": "/Applications"},
        **finder_settings(bundle, background),
        "background": str(background) if background else "builtin-arrow",
        "icon": str(icon) if icon.is_file() else None,
    }
    try:
        build_dmg(str(image), bundle.stem, settings=settings)
    except DMGError as error:
        raise ValueError(str(error)) from error


def check_background(background):
    if background:
        background = background.resolve()
        if not background.is_file() or background.suffix.lower() not in (".png", ".tiff"):
            raise ValueError("Choose a Finder background PNG or TIFF.")
    return background


def package(run, bundle, output, background, signer):
    if bundle.is_symlink() or not bundle.is_dir() or bundle.suffix != ".app":
        raise ValueError("Pass a finished macOS .app bundle.")
    bundle = bundle.resolve()
    output = output or bundle.with_suffix(".dmg")
    output = output.parent.resolve() / output.name
    if (output.suffix != ".dmg" or bundle in output.parents or output.is_symlink()
            or (output.exists() and not output.is_file())):
        raise ValueError("Choose a regular .dmg file outside the app.")
    background = check_background(background)
    profile = signer.notarize if signer else None
    submission = None

    def check_app(app):
        run("codesign", "--verify", "--strict", "--deep", app)
        if signer:
            signing.verify(run, "macos", app, developer_id=bool(profile))
        if profile:
            run("xcrun", "stapler", "validate", app)

    check_app(bundle)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".capillary-dmg-") as tmp:
        image = Path(tmp) / output.name
        layout(bundle, image, background)
        if signer:
            keychain = ["--keychain", signer.keychain] if signer.keychain else []
            run("codesign", "--sign", signer.identity, *keychain,
                "--timestamp=none" if signer.no_timestamp else "--timestamp", image)
            run("codesign", "--verify", "--strict", image)
            if profile:
                submission = signing.notarize(run, image, image, profile)
                run("codesign", "--verify", "--strict", image)
                run("spctl", "--assess", "--type", "open", "--context", "context:primary-signature",
                    "--verbose=4", image)
        run("hdiutil", "verify", "-quiet", image)
        mount = Path(tmp) / "mounted"
        mount.mkdir()
        run("hdiutil", "attach", "-quiet", "-readonly", "-nobrowse", "-noautoopen",
            "-mountpoint", mount, image)
        try:
            if (mount / "Applications").readlink() != Path("/Applications"):
                raise ValueError("Incorrect Applications shortcut in the disk image.")
            app = mount / bundle.name
            if profile:
                # Assess an installed copy, independent of the mounted image's ticket.
                app = Path(tmp) / bundle.name
                run("ditto", mount / bundle.name, app)
            check_app(app)
        finally:
            run("hdiutil", "detach", "-quiet", mount)
        if profile:
            run("spctl", "--assess", "--type", "execute", "--verbose=4", app)
            # Some macOS versions return zero even when reporting a fatal issue.
            report = json.loads(run("syspolicy_check", "distribution", app, "--json", capture=True))
            if not isinstance(report, dict) or report.get("output") != []:
                raise ValueError(f"macOS distribution check reported issues: {report}")
        image.replace(output)
    return submission
