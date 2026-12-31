"""Static update channels. Only explicit releases create update artifacts."""
import base64
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import quote, urlsplit
import xml.etree.ElementTree as ET
import zipfile

import signing


def validate(settings):
    if not isinstance(settings, dict) or settings.keys() - {"url", "macPublicKey", "cohorts"}:
        raise ValueError("updates requires url and optionally macPublicKey and cohorts.")
    if type(settings.get("cohorts", False)) is not bool:
        raise ValueError("updates.cohorts must be true or false.")
    url = settings.get("url")
    if not isinstance(url, str) or not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?(?:/[\w.~-]+)*/?", url, re.ASCII):
        raise ValueError("Use a plain HTTPS update directory without credentials, query or fragment.")
    parts = urlsplit(url)
    labels = (parts.hostname or "").split(".")
    if (any(not label or len(label) > 63 or label.startswith("-") or label.endswith("-") for label in labels)
            or parts.port == 0 or any(p in (".", "..") for p in parts.path.split("/"))):
        raise ValueError("Invalid update host or directory.")
    if "macPublicKey" in settings:
        key = settings["macPublicKey"]
        if not isinstance(key, str) or len(base64.b64decode(key, validate=True)) != 32:
            raise ValueError("macPublicKey must be a base64 Sparkle Ed25519 public key.")


def channel_url(config, channel):
    if channel not in ("stable", "beta", "nightly"):
        raise ValueError("Unknown update channel.")
    base = config["updates"]["url"].rstrip("/")
    return base if channel == "stable" else base + "/" + channel


def url(config, filename):
    return config["updates"]["url"].rstrip("/") + "/" + quote(filename)


def configure(run, system, project, config, directory):
    settings = dict(config.get("updates", {}), url=directory.rstrip("/"))
    validate(settings)
    if system == "macos":
        import sparkle
        with tempfile.TemporaryDirectory() as folder:
            key = sparkle.key(run, Path(folder), config["id"], create="macPublicKey" not in settings)
        if settings.get("macPublicKey", key) != key:
            raise ValueError("The Sparkle key differs from macPublicKey. Restore the original Keychain entry.")
        settings["macPublicKey"] = key
    elif system != "windows":
        raise ValueError("Automatic updates require macOS or Windows.")
    validate(settings)
    manifest = project / "capillary.json"
    with tempfile.TemporaryDirectory(dir=project) as tmp:
        updated = Path(tmp) / manifest.name
        updated.write_text(json.dumps(dict(config, updates=settings), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        updated.replace(manifest)
    print(f"Configured {config['id']} for {settings['url']}. Run capillary release to create update files.")


def windows_identity(config, publisher):
    if len(config["id"]) > 50:
        raise ValueError("MSIX requires an application ID of at most 50 characters.")
    parts = config["version"].split(".")
    if any(len(p) > 5 or int(p) > 65535 or str(int(p)) != p for p in parts):
        raise ValueError("Use version components from 0 to 65535 without leading zeroes for MSIX.")
    return dict(Name=config["id"], Version=config["version"] + ".0",
                ProcessorArchitecture="x64", Publisher=publisher)


def windows_manifest(config, identity):
    root = ET.Element("Package", {
        "xmlns": "http://schemas.microsoft.com/appx/manifest/foundation/windows10",
        "xmlns:uap": "http://schemas.microsoft.com/appx/manifest/uap/windows10",
        "xmlns:rescap": "http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities",
        "IgnorableNamespaces": "uap rescap",
    })
    ET.SubElement(root, "Identity", identity)
    props = ET.SubElement(root, "Properties")
    name = config["name"]
    ET.SubElement(props, "DisplayName").text = name
    ET.SubElement(props, "PublisherDisplayName").text = identity["Publisher"]
    ET.SubElement(props, "Logo").text = "Assets\\Logo50.png"
    ET.SubElement(ET.SubElement(root, "Dependencies"), "TargetDeviceFamily", Name="Windows.Desktop",
                  MinVersion="10.0.18362.0", MaxVersionTested="10.0.26100.0")
    ET.SubElement(ET.SubElement(root, "Resources"), "Resource", Language="en-US")
    app = ET.SubElement(ET.SubElement(root, "Applications"), "Application", Id="App",
                        Executable=name + ".exe", EntryPoint="Windows.FullTrustApplication")
    ET.SubElement(app, "uap:VisualElements", DisplayName=name, Description=name, BackgroundColor="transparent",
                  Square150x150Logo="Assets\\Logo150.png", Square44x44Logo="Assets\\Logo44.png")
    if config.get("desktop"):
        import windows_desktop
        windows_desktop.extend(root, app, config["desktop"])
    ET.SubElement(ET.SubElement(root, "Capabilities"), "rescap:Capability", Name="runFullTrust")
    return ET.ElementTree(root)


def windows_feed(config, identity, package, feed):
    root = ET.Element("AppInstaller", xmlns="http://schemas.microsoft.com/appx/appinstaller/2018",
                      Version=identity["Version"], Uri=url(config, feed))
    ET.SubElement(root, "MainPackage", identity, Uri=url(config, package))
    checks = ET.SubElement(root, "UpdateSettings")
    ET.SubElement(checks, "OnLaunch", HoursBetweenUpdateChecks="6", ShowPrompt="false",
                  UpdateBlocksActivation="false")
    ET.SubElement(checks, "AutomaticBackgroundTask")
    return ET.ElementTree(root)


def windows_release(run, bundle, published, config, signer):
    # Get the exact X.500 name from the verified executable, including escaping.
    script = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$exe = $env:CAP_MSIX_EXE
$source = if (Test-Path -LiteralPath $env:CAP_MSIX_ICON) {
    [Drawing.Image]::FromFile($env:CAP_MSIX_ICON)
} else {
    [Drawing.Icon]::ExtractAssociatedIcon($exe).ToBitmap()
}
foreach ($size in 44,50,150) {
    $img = [Drawing.Bitmap]::new($source, $size, $size)
    $img.Save("Logo$size.png", [Drawing.Imaging.ImageFormat]::Png)
    $img.Dispose()
}
$source.Dispose()
$subject = (Get-AuthenticodeSignature -LiteralPath $exe).SignerCertificate.Subject
if (!$subject) { throw 'Missing MSIX publisher' }
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($subject))
"""
    work = bundle.parent
    package = work / published.with_suffix(".msix").name
    feed = work / (config["id"] + ".appinstaller")
    with tempfile.TemporaryDirectory(dir=work) as folder:
        source = Path(folder) / "package"
        shutil.copytree(bundle, source)
        assets = source / "Assets"
        assets.mkdir()
        output = run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script,
                     cwd=assets, capture=True, env=dict(os.environ, CAP_MSIX_EXE=str(bundle / (bundle.name + ".exe")),
                                                       CAP_MSIX_ICON=str(work / "256.png")))
        publisher = base64.b64decode(output.strip(), validate=True).decode("utf-8")
        identity = windows_identity(config, publisher)
        windows_manifest(config, identity).write(source / "AppxManifest.xml", encoding="utf-8", xml_declaration=True)
        run("makeappx.exe", "pack", "/d", source, "/p", package, "/o")
        signing.sign_windows(run, [package], signer)
        run(signing.signtool(), "verify", "/pa", "/all", "/tw", package)
        with zipfile.ZipFile(package) as packed:
            entries = set(packed.namelist())
            for path in bundle.rglob("*"):
                if path.is_file():
                    name = path.relative_to(bundle).as_posix()
                    if name not in entries or packed.read(name) != path.read_bytes():
                        raise ValueError(f"Missing or changed MSIX payload file: {name}")
    windows_feed(config, identity, package.name, feed.name).write(feed, encoding="utf-8", xml_declaration=True)
    return [package, feed]
