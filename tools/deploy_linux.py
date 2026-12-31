"""Build a flat amd64 APT repository. Only the signing runner needs a private key."""
from email.utils import formatdate
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import tempfile

import distribution
import updates


def package_name(config):
    return f"{config['id'].lower()}_{config['version']}_amd64.deb"


def metadata(index, date):
    return (f"Origin: Capillary\nLabel: Capillary\nDate: {date}\nArchitectures: amd64\n"
            f"Acquire-By-Hash: yes\nSHA256:\n {distribution.digest(index)} {index.stat().st_size} Packages\n")


def build(project, out, channel):
    import cli
    if cli.SYSTEM != "linux" or platform.machine() != "x86_64":
        raise ValueError("Deploy requires an amd64 Linux runner.")
    key = os.getenv("CAPILLARY_APT_FINGERPRINT", "")
    if not re.fullmatch("[A-Fa-f0-9]{40}", key):
        raise ValueError("Configure CAPILLARY_APT_FINGERPRINT on the Linux runner.")
    config = cli.config_for(project)
    package = out / package_name(config)
    if cli.main(["installer", str(project), "--format", "deb", "--output-dir", str(out),
                 "--maintainer", os.getenv("CAPILLARY_DEB_MAINTAINER", "")]):
        raise ValueError("Linux installer failed.")
    fields = cli.run("dpkg-deb", "--field", package, capture=True).rstrip()
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        index = work / "Packages"
        index.write_bytes((f"{fields}\nFilename: {package.name}\nSize: {package.stat().st_size}\n"
                           f"SHA256: {distribution.digest(package)}\n\n").encode())
        index = index.replace(out / (distribution.digest(index) + ".packages"))
        release = work / "Release"
        release.write_bytes(metadata(index, formatdate(usegmt=True)).encode())
        feed = out / "InRelease"
        cli.run("gpg", "--batch", "--local-user", key, "--digest-algo", "SHA256",
                "--output", feed, "--clearsign", release)
        ring = work / "signer.gpg"
        cli.run("gpg", "--batch", "--output", ring, "--export", key)
        verify_signature(feed, index, ring)
    report = {k: config[k] for k in ("id", "name", "version")}
    report.update(platform="linux", channel=channel, feed=updates.channel_url(config, channel) + "/InRelease",
                  sha256={p.name: distribution.digest(p) for p in (package, index, feed)})
    (out / "linux.json").write_text(json.dumps(report) + "\n", encoding="utf-8")


def verify_signature(feed, index, ring):
    data = subprocess.check_output(["gpgv", "--keyring", str(ring.resolve()), "--output", "-", str(feed)])
    content = data.decode("ascii").replace("\r\n", "\n")
    date = re.search(r"^Date: ([ -~]+)$", content, re.M)
    if not date or content != metadata(index, date[1]):
        raise ValueError("APT signature does not cover the expected Packages index.")


def verify(folder, config, channel, commit, run, ring):
    receipt = folder / "linux.json"
    package, feed = folder / package_name(config), folder / "InRelease"
    indexes = list(folder.glob("*.packages"))
    if (len(indexes) != 1 or set(folder.iterdir()) != {receipt, package, feed, indexes[0]}
            or any(p.is_symlink() or not p.is_file() or not p.stat().st_size for p in folder.iterdir())
            or any(p.stat().st_size > 65536 for p in (receipt, feed, indexes[0]))):
        raise ValueError("Unexpected Linux release files.")
    index = indexes[0]
    report = json.loads(receipt.read_bytes())
    hashes = {p.name: distribution.digest(p) for p in (package, index, feed)}
    if (report != dict(id=config["id"], name=config["name"], version=config["version"], platform="linux",
                       channel=channel, feed=updates.channel_url(config, channel) + "/InRelease",
                       sourceCommit=commit, workflowRun=run, sha256=hashes)
            or index.name != hashes[index.name] + ".packages"):
        raise ValueError("Linux receipt, source or SHA-256 mismatch.")
    fields = index.read_text(encoding="utf-8").rstrip("\n").split("\n")
    expected = {"Package": config["id"].lower(), "Version": config["version"], "Architecture": "amd64",
                "Filename": package.name, "SHA256": hashes[package.name], "Size": str(package.stat().st_size)}
    for key, value in expected.items():
        if [f for f in fields if f.lower().startswith(key.lower() + ":")] != [f"{key}: {value}"]:
            raise ValueError(f"Incorrect APT package field: {key}.")
    if any(not field.strip() for field in fields):
        raise ValueError("Expected one APT package.")
    verify_signature(feed, index, ring)
    return receipt, [package, index], feed
