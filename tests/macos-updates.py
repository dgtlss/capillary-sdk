"""Invoked by macos-signing.sh with a disposable identity and project."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import threading
from unittest.mock import patch
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import signing
import sparkle

project, identity, chain = sys.argv[1:]
project = Path(project).resolve()
run = cli.run
secret = project.parent / "sparkle-test-key"
public = run("xcrun", "swift", "-e", """
import Foundation
import CryptoKit
let key = Curve25519.Signing.PrivateKey()
try key.rawRepresentation.base64EncodedData().write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
print(key.publicKey.rawRepresentation.base64EncodedString())
""", secret, capture=True).strip()


def temporary_key(tool, *args, **kwargs):
    if Path(tool).name == "generate_keys":
        assert args[-1] == "-p"
        return public
    if Path(tool).name == "sign_update":
        assert args[0] == "--account"
        args = ("--ed-key-file", secret, *args[2:])
    return run(tool, *args, **kwargs)


def verify_feed(run, system, bundle, archive, published, args, signer, app_id, config):
    assert (bundle / "Contents/Resources/Sparkle-LICENSE.txt").is_file()
    info = plistlib.loads((bundle / "Contents/Info.plist").read_bytes())
    assert info["SUPublicEDKey"] == public and info["SURequireSignedFeed"]
    assert info["CapillaryCohorts"] is True
    assert info["SUFeedURL"] == "https://updates.example.org/stable/dev.capillary.test.sign.xml"
    assert "Sparkle.framework" in run("otool", "-L", cli.binary(bundle, config["name"]), capture=True)
    run("codesign", "--verify", "--deep", "--strict", bundle)
    if config["version"] == "0.1.0":
        previous.write_bytes(archive.read_bytes())
        return
    delta = sparkle.delta(run, bundle, published, config, previous)
    # Put every rollout group past the delay before checking discovery.
    with patch.object(sparkle, "formatdate", return_value="Thu, 01 Jan 2026 00:00:00 GMT"):
        feed = sparkle.appcast(run, bundle, archive, published, config, delta=delta, rollout=2, notes="A & B")
    entry = ET.parse(feed).find("./channel/item")
    assert entry.findtext("{*}phasedRolloutInterval") == "7200"
    assert entry.findtext("description") == "A & B"
    assert entry.find("{*}deltas/enclosure").get("url").endswith("-from-0.1.0.delta")
    item = ET.parse(feed).find("./channel/item/enclosure")
    assert item.get("url").endswith("/Test%20Sign-0.1.1-macos-arm64.zip")
    signature = item.get("{http://www.andymatuschak.org/xml-namespaces/sparkle}edSignature")
    sdk = bundle.parent / ".sparkle"
    host = bundle.parent / "Probe.app/Contents"
    (host / "MacOS").mkdir(parents=True)
    class Feed(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "application/rss+xml")
            self.end_headers()
            self.wfile.write(feed.read_bytes())

    server = HTTPServer(("127.0.0.1", 0), Feed)
    info.update(CFBundleExecutable="Probe", CFBundleVersion="0.0.1", CFBundleShortVersionString="0.0.1",
                SUFeedURL=f"http://127.0.0.1:{server.server_port}/appcast.xml", SUEnableAutomaticChecks=False, SUAutomaticallyUpdate=False)
    (host / "Info.plist").write_bytes(plistlib.dumps(info))
    probe = host / "MacOS/Probe"
    run("clang", "-fobjc-arc", "-F", sdk, "-framework", "Sparkle", "-framework", "AppKit",
        "-Xlinker", "-rpath", "-Xlinker", sdk, Path(__file__).with_name("sparkle.m"), "-o", probe)
    with server:
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            run(probe, timeout=20)
        finally:
            server.shutdown()
            worker.join()
    for path, extra in [(archive, [signature]), (feed, [])]:
        data = path.read_bytes()
        if path == feed:
            data = data.replace(b"Test Sign", b"Fake Sign")
        else:
            data += b"corruption"
        path.write_bytes(data)
        try:
            run(bundle.parent / ".sparkle/bin/sign_update", *sparkle.account(config["id"]), "--verify",
                path, *extra, capture=True, stderr=subprocess.PIPE)
        except subprocess.CalledProcessError:
            continue
        raise AssertionError(f"Accepted altered {path.name}")


previous = project.parent / "old.zip"
manifest = project / "capillary.json"
config = cli.config_for(project)
config["updates"] = {"url": "https://updates.example.org/stable", "macPublicKey": public, "cohorts": True}
manifest.write_text(json.dumps(config))
args = argparse.Namespace(output_dir=None, background=None, helper=[], resource=[])
signer = signing.Signing(identity, no_timestamp=True, keychain=Path(chain))
with patch.object(cli, "run", temporary_key), patch.object(cli.distribution, "finish", verify_feed):
    cli.build(project, archive=True, signer=signer, release=args)
    config["version"] = "0.1.1"
    manifest.write_text(json.dumps(config))
    cli.build(project, archive=True, signer=signer, release=args)
print("Sparkle embedding, signed feed and tamper checks passed.")
