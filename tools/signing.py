"""Release signing via the platform certificate store. Private keys stay with the OS."""
from dataclasses import dataclass
import filecmp
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from typing import Optional
from urllib.parse import urlsplit
import zipfile


@dataclass(frozen=True)
class Signing:
    identity: str
    no_timestamp: bool = False
    timestamp_url: Optional[str] = None
    machine_store: bool = False
    keychain: Optional[Path] = None
    notarize: Optional[str] = None


def arguments(parser, package):
    group = parser.add_argument_group("release signing")
    group.add_argument("--sign", metavar="IDENTITY",
                       help="Mac Keychain identity or Windows certificate thumbprint")
    group.add_argument("--keychain", type=Path, help="macOS signing keychain path")
    group.add_argument("--machine-store", action="store_true", help="Windows LocalMachine personal store")
    timestamps = group.add_mutually_exclusive_group()
    timestamps.add_argument("--timestamp-url", metavar="URL", help="Windows RFC 3161 timestamp service")
    timestamps.add_argument("--no-timestamp", action="store_true", help="skip timestamping for local tests")
    if package:
        group.add_argument("--notarize", metavar="PROFILE",
                           help="submit the Mac app to Apple using a notarytool Keychain profile and staple it")


def options(args, system):
    profile = getattr(args, "notarize", None)
    if args.sign is None:
        if (args.no_timestamp or args.timestamp_url is not None or args.machine_store
                or args.keychain is not None or profile is not None):
            raise ValueError("Signing options require --sign IDENTITY.")
        return None
    identity = args.sign.strip()
    if not identity or identity.startswith("-"):
        raise ValueError("Specify a certificate with --sign. Omit the option for a local build.")
    if system == "windows":
        if args.keychain is not None or profile is not None:
            raise ValueError("--keychain and --notarize are macOS options.")
        identity = identity.replace(" ", "").upper()
        if not re.fullmatch("[0-9A-F]{40}", identity):
            raise ValueError("Windows --sign needs the 40 hexadecimal digits of a certificate thumbprint.")
        if args.timestamp_url is not None:
            url = urlsplit(args.timestamp_url)
            if url.scheme not in ("http", "https") or not url.hostname or url.username is not None:
                raise ValueError("Use an HTTP(S) timestamp URL without credentials.")
    elif system == "macos":
        if args.machine_store or args.timestamp_url is not None:
            raise ValueError("--machine-store and --timestamp-url are Windows options.")
        if profile is not None and (not profile.strip() or profile.startswith("-") or args.no_timestamp):
            raise ValueError("Notarization requires a Keychain profile and a timestamped signature.")
    else:
        raise ValueError("Release signing is available on macOS and Windows.")
    return Signing(identity, args.no_timestamp, args.timestamp_url, args.machine_store,
                   args.keychain.resolve() if args.keychain else None, profile)


def signtool():
    tool = shutil.which("signtool.exe")
    if not tool:
        raise ValueError("Install Windows SDK Signing Tools and open an x64 Native Tools prompt.")
    return tool


def windows_files(bundle):
    # The application directory may have been renamed since extraction.
    files = sorted((p for p in bundle.iterdir() if p.suffix.lower() in (".dll", ".exe")),
                   key=lambda p: (p.suffix.lower(), p.name.lower()))
    if (not (bundle / "Capillary.dll").is_file() or not any(p.suffix.lower() == ".exe" for p in files)
            or any(p.is_symlink() or not p.is_file() for p in files)):
        raise ValueError("Expected a Windows app folder with an executable and Capillary.dll.")
    return files


def verify_windows_publisher(run, files, identity):
    # SignTool verifies trust. Also bind each extracted file to the requested
    # publisher and require a timestamp. Pass file paths as data, never script.
    script = r"""
$ErrorActionPreference = 'Stop'
foreach ($path in (ConvertFrom-Json -InputObject $env:CAPILLARY_SIGNED_FILES)) {
    $sig = Get-AuthenticodeSignature -LiteralPath $path
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne $env:CAPILLARY_SIGNER -or !$sig.TimeStamperCertificate) {
        throw "Invalid publisher or missing timestamp on $path"
    }
}
"""
    run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script,
        env=dict(os.environ, CAPILLARY_SIGNED_FILES=json.dumps([str(p) for p in files]),
                 CAPILLARY_SIGNER=identity))


def verify(run, system, bundle, *, timestamp=False, developer_id=False):
    if system == "macos":
        if not bundle.is_dir() or bundle.suffix != ".app":
            raise ValueError("Pass the path to a macOS .app bundle.")
        # A structurally valid ad hoc signature must never pass a certificate check.
        requirement = "certificate leaf[subject.CN] exists"
        if developer_id:
            requirement = "anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
        run("codesign", "--verify", "--strict", "-R=" + requirement, bundle)
    elif system == "windows":
        tool = signtool()
        run(tool, "verify", "/pa", "/all", *(["/tw"] if timestamp else []), *windows_files(bundle))
    else:
        raise ValueError("Signature verification is available on macOS and Windows.")


def sign_mac(run, path, config):
    keychain = ["--keychain", config.keychain] if config.keychain else []
    run("codesign", "--force", "--sign", config.identity, *keychain, "--options", "runtime",
        "--timestamp=none" if config.no_timestamp else "--timestamp", path)


def sign_windows(run, files, config):
    args = [signtool(), "sign", "/fd", "SHA256", "/s", "My", "/sha1", config.identity]
    if config.machine_store:
        args.append("/sm")
    if not config.no_timestamp:
        args.extend(["/tr", config.timestamp_url or "http://timestamp.digicert.com", "/td", "SHA256"])
    run(*args, *files)


def sign(run, system, bundle, config):
    if system == "macos":
        sign_mac(run, bundle, config)
    elif system == "windows":
        sign_windows(run, windows_files(bundle), config)
    verify(run, system, bundle, timestamp=not config.no_timestamp, developer_id=bool(config.notarize))


def notarize(run, bundle, archive, profile):
    print(f"Submitting {bundle.name} to Apple's notary service...", flush=True)
    try:
        response = run("xcrun", "notarytool", "submit", archive, "--keychain-profile", profile,
                       "--wait", "--output-format", "json", capture=True)
    except subprocess.CalledProcessError as error:
        # Some notarytool versions exit nonzero with the rejection in stdout.
        if error.stdout:
            raise ValueError(f"Notarization failed. {error.stdout.strip()}") from error
        raise
    reply = json.loads(response)
    if not isinstance(reply, dict):
        raise ValueError("Unexpected response from notarytool.")
    if reply.get("status") != "Accepted":
        raise ValueError(f"Notarization status {reply.get('status', 'unknown')}. "
                         f"Check the notarytool log for submission {reply.get('id', 'unknown')}.")
    submission = reply.get("id")
    if not isinstance(submission, str) or not submission:
        raise ValueError("Missing Apple submission ID.")
    print(f"Apple accepted {bundle.name} ({submission})", flush=True)
    run("xcrun", "stapler", "staple", bundle)
    run("xcrun", "stapler", "validate", bundle)
    return submission


def verify_archive(run, system, archive, bundle, config):
    # Check exactly what the recipient will extract, including a stapled ticket.
    with tempfile.TemporaryDirectory(dir=archive.parent) as tmp:
        unpacked = Path(tmp) / bundle.name
        if system == "macos":
            run("ditto", "-x", "-k", archive, tmp)
        else:
            with zipfile.ZipFile(archive) as package:
                package.extractall(tmp)
        verify(run, system, unpacked, timestamp=not config.no_timestamp, developer_id=bool(config.notarize))
        if system == "windows":
            files = windows_files(unpacked)
            staged = windows_files(bundle)
            if ([path.name for path in files] != [path.name for path in staged]
                    or any(not filecmp.cmp(a, b, shallow=False) for a, b in zip(files, staged))):
                raise ValueError("Extracted Windows binaries differ from the signed app.")
            if not config.no_timestamp:
                verify_windows_publisher(run, files, config.identity)
        if config.notarize:
            run("codesign", "--verify", "--deep", "--strict", unpacked)
            run("xcrun", "stapler", "validate", unpacked)
            run("spctl", "--assess", "--type", "execute", "--verbose=4", unpacked)
