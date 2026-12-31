"""Signed macOS and Windows distribution workflows."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

import dmg
import signing
import updates
import windows


def arguments(parser):
    parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
    parser.add_argument("--sign", metavar="IDENTITY", help="Developer ID Application identity or Windows certificate thumbprint")
    parser.add_argument("--notarize", metavar="PROFILE", help="notarytool Keychain profile")
    parser.add_argument("--keychain", type=Path, help="macOS signing keychain path")
    store = parser.add_mutually_exclusive_group()
    store.add_argument("--machine-store", action="store_true", default=None, help="Windows LocalMachine personal store")
    store.add_argument("--user-store", dest="machine_store", action="store_false", default=None,
                       help="Windows CurrentUser personal store (default)")
    parser.add_argument("--timestamp-url", metavar="URL", help="Windows RFC 3161 timestamp service")
    parser.add_argument("--helper", type=Path, action="append", default=[], help="native binary to bundle and sign (repeatable)")
    parser.add_argument("--resource", type=Path, action="append", default=[], help="extra resource file (repeatable)")
    parser.add_argument("--background", type=Path, help="1x Finder background PNG or TIFF")
    parser.add_argument("--output-dir", type=Path, help="destination for downloads and receipt (default .capillary/distribution)")
    parser.add_argument("--channel", choices=("stable", "beta", "nightly"), default="stable")
    parser.add_argument("--notes", type=Path, help="UTF-8 Markdown release notes")
    parser.add_argument("--rollout-hours", type=int, default=0, help="hours between Sparkle rollout groups")
    parser.add_argument("--delta-from", type=Path, help="previous signed macOS update ZIP")
    parser.set_defaults(no_timestamp=False)


def options(args, system):
    if system not in ("macos", "windows"):
        raise ValueError("The release command requires macOS or Windows.")
    mac = system == "macos"
    settings = Path.home() / ".config/capillary/release.json"
    keys = {"sign", "notarize"} if mac else {"sign", "machine_store", "timestamp_url"}
    if any(getattr(args, key) is None for key in keys) and settings.exists():
        defaults = json.loads(settings.read_text(encoding="utf-8-sig"))
        if not isinstance(defaults, dict) or not defaults.keys() <= keys:
            raise ValueError(f"Expected only {', '.join(sorted(keys))} in {settings}.")
        for key, value in defaults.items():
            if not isinstance(value, bool if key == "machine_store" else str):
                raise ValueError(f"Invalid {key} in {settings}.")
            if getattr(args, key) is None:
                setattr(args, key, value)
    if args.sign is None or (mac and args.notarize is None):
        required = "--sign IDENTITY and --notarize PROFILE" if mac else "--sign THUMBPRINT"
        raise ValueError(f"Release requires {required} or defaults in {settings}.")
    if mac and args.machine_store is not None:
        raise ValueError("Certificate store flags require Windows.")
    if not mac and args.background:
        raise ValueError("--background requires macOS.")
    args.machine_store = bool(args.machine_store)
    signer = signing.options(args, system)
    if mac:
        dmg.require_builder()
    else:
        signing.signtool()
    return signer


def assemble(run, system, bundle, args, signer):
    if system == "windows":
        for sources, folder in ((args.resource, bundle / "resources"), (args.helper, bundle)):
            for source in sources:
                dest = folder / source.name
                native = source.suffix.lower() in (".exe", ".dll")
                if native != (folder == bundle):
                    raise ValueError("Use --helper for Windows EXE and DLL files and --resource for data.")
                if (not windows.valid_component(source.name) or source.is_symlink()
                        or not source.is_file() or dest.exists()):
                    raise ValueError(f"Missing, linked, invalid or conflicting file: {source}")
                shutil.copyfile(source, dest)
        return
    if args.background:
        dmg.finder_settings(bundle, dmg.check_background(args.background))
    for folder, sources in (("Resources", args.resource), ("MacOS", args.helper)):
        for source in sources:
            dest = bundle / "Contents" / folder / source.name
            if source.is_symlink() or not source.is_file() or dest.exists():
                raise ValueError(f"Missing, linked or conflicting {folder} file: {source}")
            shutil.copyfile(source, dest)
            if folder == "MacOS":
                dest.chmod(0o755)
                signing.sign_mac(run, dest, signer)
                run("codesign", "--verify", "--strict", dest)


def digest(path):
    checksum = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(chunk)
    return checksum.hexdigest()


def check_output(dest):
    if dest.is_symlink() or (dest.exists() and not dest.is_file()):
        raise ValueError(f"Refusing to replace a linked or non-file release output: {dest}")


def publish(files):
    # All files are staged on the destination volume. Keep the previous set
    # until every rename succeeds, including when interrupted between files.
    with tempfile.TemporaryDirectory(dir=files[0][0].parent) as tmp:
        moved = []
        try:
            for source, dest in files:
                check_output(dest)
                backup = Path(tmp) / dest.name
                moved.append((source, dest, backup))
                if dest.exists():
                    dest.rename(backup)
                source.replace(dest)
        except (OSError, ValueError, KeyboardInterrupt):
            for source, dest, backup in reversed(moved):
                if backup.exists():
                    backup.replace(dest)
                elif not source.exists():
                    dest.unlink(missing_ok=True)
            raise


def finish(run, system, bundle, archive, published, args, signer, app_id, config):
    files = [(archive, published)]
    report = {key: config[key] for key in ("id", "name", "version")}
    report.update(platform=system, channel=getattr(args, "channel", "stable"),
                  sha256={published.name: digest(archive)})
    if getattr(args, "notes_text", None):
        report["notes"] = args.notes_text
    if system == "macos":
        image = bundle.parent / published.with_suffix(".dmg").name
        image_id = dmg.package(run, bundle, image, args.background, signer)
        report["submissions"] = {"app": app_id, "dmg": image_id}
        report["sha256"][image.name] = digest(image)
        files.append((image, published.with_suffix(".dmg")))
    else:
        report["thumbprint"] = signer.identity
        report["binaries"] = {path.name: digest(path) for path in signing.windows_files(bundle)}
    feed = None
    if "updates" in config:
        if system == "windows":
            artifacts = updates.windows_release(run, bundle, published, config, signer)
        else:
            import sparkle
            delta = sparkle.delta(run, bundle, published, config, args.delta_from) if args.delta_from else None
            artifacts = [delta[0]] if delta else []
            artifacts.append(sparkle.appcast(run, bundle, archive, published, config, delta=delta,
                                             notes=report.get("notes"), rollout=args.rollout_hours))
        feed = artifacts[-1]
        for path in artifacts:
            report["sha256"][path.name] = digest(path)
        files.extend((path, published.parent / path.name) for path in artifacts[:-1])
        report["feed"] = updates.url(config, feed.name)
    receipt = bundle.parent / published.with_suffix(".json").name
    receipt.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    files.append((receipt, published.with_suffix(".json")))
    # Replace the stable feed last, after the versioned downloads and receipt.
    if feed:
        files.append((feed, published.parent / feed.name))
    publish(files)
    for _, dest in files:
        print(f"Released {dest}", flush=True)
    if feed and not getattr(args, "publish", False):
        payload = published if system == "macos" else published.with_suffix(".msix")
        print(f"Upload {payload.name} first, then publish {feed.name} at {report['feed']}.")
    return published.with_suffix(".json")


def next_version(current, part):
    index = ("major", "minor", "patch").index(part)
    numbers = list(map(int, current.split(".")))
    numbers[index] += 1
    return ".".join(map(str, numbers[:index+1] + [0] * (2-index)))


def bump(project, config, part):
    version = next_version(config["version"], part)
    updated = dict(config, version=version)
    with tempfile.TemporaryDirectory(dir=project) as tmp:
        manifest = Path(tmp) / "capillary.json"
        manifest.write_text(json.dumps(updated, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        manifest.replace(project / manifest.name)
    print(version)


def notes(project, config, since):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=project, encoding="utf-8").strip()
    start = git("rev-parse", "--verify", "--end-of-options", since + "^{commit}") if since else None
    log = git("log", "--no-merges", "--format=- %s", start + "..HEAD" if start else "HEAD", "--", ".")
    print(f"# {config['name']} {config['version']}\n\n{log}")


def validate_release(args, config, system):
    if args.stage and "updates" not in config:
        raise ValueError("Staging requires update feeds.")
    if args.stage and not args.publish:
        raise ValueError("--stage requires --publish.")
    if (args.rollout_hours or args.delta_from) and "updates" not in config:
        raise ValueError("Configure updates before requesting phased or delta releases.")
    if args.rollout_hours and (args.platform == "windows" or (args.platform == "host" and system == "windows")):
        raise ValueError("Use --stage for Windows. Phased rollouts require a macOS target.")
    if not 0 <= args.rollout_hours <= 720:
        raise ValueError("--rollout-hours must be between 0 and 720.")
    if args.delta_from and (system != "macos" or args.platform == "windows" or not args.delta_from.is_file()):
        raise ValueError("Provide a previous signed ZIP on macOS.")
    if args.notes:
        if args.notes.stat().st_size > 65536:
            raise ValueError("Use at most 64 KiB of release notes.")
        args.notes_text = args.notes.read_text(encoding="utf-8")
        if any(ord(c) < 32 and c not in "\t\r\n" for c in args.notes_text):
            raise ValueError("Invalid control character in release notes.")
