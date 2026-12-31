"""Sparkle 2 integration for opted-in, signed macOS releases."""
import hashlib
from email.utils import formatdate
import plistlib
import os
import re
import subprocess
import zipfile
from pathlib import Path
import shutil
import tempfile
import urllib.request
import xml.etree.ElementTree as ET

import signing
import updates

VERSION = "2.11.2"
SHA256 = "5bf1bedbee125ed4de7fa2499969976ba5bd8e2a5bd0c2e3a6ad8757178ac528"


def unpack(run, work):
    # Only cache the archive, never execute cached unpacked tools.
    cache = Path.home() / "Library/Caches/Capillary"
    cache.mkdir(parents=True, exist_ok=True)
    name = f"Sparkle-{VERSION}.tar.xz"
    archive = cache / name
    if not archive.is_file():
        location = f"https://github.com/sparkle-project/Sparkle/releases/download/{VERSION}/{name}"
        print(f"Downloading Sparkle {VERSION}...", flush=True)
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            download = Path(tmp) / name
            with urllib.request.urlopen(location, timeout=60) as response, download.open("wb") as dest:
                shutil.copyfileobj(response, dest)
            if hashlib.sha256(download.read_bytes()).hexdigest() != SHA256:
                raise ValueError("Unexpected Sparkle download digest.")
            download.replace(archive)
    sdk = work / ".sparkle"
    sdk.mkdir()
    data = archive.read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError(f"Unexpected Sparkle digest. Remove {archive} and retry.")
    private = sdk / name
    private.write_bytes(data)
    run("/usr/bin/tar", "-xpf", private, "-C", sdk, "./Sparkle.framework", "./LICENSE", "./bin")
    return sdk


def account(identifier):
    return ["--account", "capillary." + identifier]


def key(run, work, identifier, *, create=False):
    tool = unpack(run, work) / "bin/generate_keys"
    if create:
        run(tool, *account(identifier))
    return run(tool, *account(identifier), "-p", capture=True).strip()


def prepare(run, bundle, config, signer):
    public = config["updates"].get("macPublicKey")
    if not public:
        raise ValueError("Run capillary updates URL on the signing Mac to set up the Sparkle key.")
    if key(run, bundle.parent, config["id"]) != public:
        raise ValueError("Wrong Sparkle key. Restore the original Keychain entry before releasing.")
    sdk = bundle.parent / ".sparkle"
    framework = bundle / "Contents/Frameworks/Sparkle.framework"
    shutil.copytree(sdk / framework.name, framework, symlinks=True)
    shutil.copyfile(sdk / "LICENSE", bundle / "Contents/Resources/Sparkle-LICENSE.txt")
    binaries = framework / "Versions/B"
    for name in ("Headers", "PrivateHeaders", "Modules"):
        (framework / name).unlink()
        shutil.rmtree(binaries / name)
    for item in ("XPCServices/Downloader.xpc", "XPCServices/Installer.xpc", "Autoupdate", "Updater.app"):
        signing.sign_mac(run, binaries / item, signer)
    signing.sign_mac(run, framework, signer)
    run("codesign", "--verify", "--deep", "--strict", framework)
    return {
        "CapillaryCohorts": config["updates"].get("cohorts", False),
        "SUFeedURL": updates.url(config, config["id"] + ".xml"),
        "SUPublicEDKey": public,
        "SUVerifyUpdateBeforeExtraction": True,
        "SURequireSignedFeed": True,
        "SURequireFeedBundleIdentifier": True,
        "SUSignedFeedFailureExpirationInterval": 0,
        "SUAllowsPackageUpdates": False,
        "SUAllowsKeyRotationBeforeExtraction": False,
        "SUEnableAutomaticChecks": True,
        "SUAutomaticallyUpdate": True,
        "SUScheduledCheckInterval": 21600,
    }


def delta(run, bundle, published, config, previous):
    """Validate the old app, build a patch and verify the reconstructed bundle."""
    tool = bundle.parent / ".sparkle/bin/BinaryDelta"
    with tempfile.TemporaryDirectory(dir=bundle.parent) as tmp:
        folder = Path(tmp)
        source = folder / bundle.name
        try:
            with zipfile.ZipFile(previous) as archive:
                for entry in archive.infolist():
                    parts = Path(entry.filename).parts
                    if not parts or parts[0] != bundle.name or ".." in parts:
                        raise ValueError("Unexpected entry in previous update ZIP.")
        except zipfile.BadZipFile as exc:
            raise ValueError("Expected a signed Capillary update ZIP.") from exc
        run("ditto", "-x", "-k", previous, folder)
        requirement = run("codesign", "-d", "-r-", bundle, capture=True, stderr=subprocess.STDOUT)
        rule = next((line for line in requirement.splitlines() if line.startswith("designated => ")), None)
        if not rule or source.is_symlink():
            raise ValueError("Expected an app with a designated signing requirement.")
        run("codesign", "--verify", "--deep", "--strict", "-R=" + rule.split(" => ", 1)[1], source)
        info = plistlib.loads((source / "Contents/Info.plist").read_bytes())
        version = info.get("CFBundleVersion", "")
        if (info.get("CFBundleIdentifier") != config["id"]
                or info.get("SUPublicEDKey") != config["updates"]["macPublicKey"]
                or info.get("SUFeedURL") != updates.url(config, config["id"] + ".xml")
                or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version)
                or tuple(map(int, version.split("."))) >= tuple(map(int, config["version"].split(".")))):
            raise ValueError("Use an older release of this app with the same update key and channel.")
        patch = bundle.parent / f"{published.stem}-from-{version}.delta"
        run(tool, "create", source, bundle, patch)
        rebuilt = folder / "Rebuilt.app"
        run(tool, "apply", source, rebuilt, patch)
        run("codesign", "--verify", "--deep", "--strict", rebuilt)
        def contents(root):
            return {path.relative_to(root): ("link", os.readlink(path)) if path.is_symlink()
                    else ("dir", None) if path.is_dir() else ("file", digest(path))
                    for path in root.rglob("*")}
        from distribution import digest
        if contents(bundle) != contents(rebuilt):
            raise ValueError("Delta reconstruction differs from the signed release.")
        return patch, version


def appcast(run, bundle, archive, published, config, *, delta=None, notes=None, rollout=0):
    tool = bundle.parent / ".sparkle/bin/sign_update"
    args = account(config["id"])

    def enclosure(parent, file, name):
        signature = run(tool, *args, "-p", file, capture=True).strip()
        run(tool, *args, "--verify", file, signature)
        return ET.SubElement(parent, "enclosure", {"url": updates.url(config, name),
                             "length": str(file.stat().st_size), "type": "application/octet-stream",
                             "sparkle:edSignature": signature})

    feed = bundle.parent / (config["id"] + ".xml")
    root = ET.Element("rss", {"version": "2.0", "xmlns:sparkle": "http://www.andymatuschak.org/xml-namespaces/sparkle"})
    channel = ET.SubElement(root, "channel")
    ET.SubElement(channel, "title").text = config["name"]
    ET.SubElement(channel, "sparkle:bundleIdentifier").text = config["id"]
    item = ET.SubElement(channel, "item")
    ET.SubElement(item, "title").text = config["name"] + " " + config["version"]
    ET.SubElement(item, "sparkle:version").text = config["version"]
    ET.SubElement(item, "sparkle:minimumSystemVersion").text = "15.0"
    if notes:
        ET.SubElement(item, "description", {"sparkle:format": "plain-text"}).text = notes
    if rollout:
        ET.SubElement(item, "pubDate").text = formatdate(usegmt=True)
        ET.SubElement(item, "sparkle:phasedRolloutInterval").text = str(rollout * 3600)
    enclosure(item, archive, published.name)
    if delta:
        file, version = delta
        element = enclosure(ET.SubElement(item, "sparkle:deltas"), file, file.name)
        element.set("sparkle:deltaFrom", version)
    ET.ElementTree(root).write(feed, encoding="utf-8", xml_declaration=True)
    run(tool, *args, feed)
    run(tool, *args, "--verify", feed)
    return feed
