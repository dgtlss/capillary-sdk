"""Read pinned source catalogs, publish immutable versions and prepare review requests."""
import argparse
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request

import plugin_spec as spec

ROOT = Path(__file__).resolve().parents[1] / "registry"
REPO = "https://github.com/dgtlss/capillary-sdk"
LIMIT = 32 * 1024 * 1024
NAMESPACE = "capillary-plugin-v1"


def _token_file(url):
    spec.https(url)
    base = Path.home() / ".config/capillary/registries"
    return base / hashlib.sha256(url.encode()).hexdigest()


def login(url):
    dest = _token_file(url)
    if os.name == "nt":
        raise ValueError("Use CAPILLARY_PLUGIN_REGISTRY and CAPILLARY_PLUGIN_TOKEN on Windows.")
    token = getpass.getpass("Read-only registry token (stored in a private file, Enter to remove): ")
    if not token:
        dest.unlink(missing_ok=True)
        return
    if not re.fullmatch(r"[!-~]{1,4096}", token):
        raise ValueError("Invalid registry token.")
    dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    _atomic(dest, token.encode())


def _atomic(dest, raw):
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        new = Path(tmp) / dest.name
        new.write_bytes(raw)
        new.chmod(0o600)
        new.replace(dest)


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Registry redirects are disabled. Pin the final HTTPS URL.")


def _download(url, *, public=False):
    creds = _token_file(url)
    token = os.environ.get("CAPILLARY_PLUGIN_TOKEN") if not public and os.environ.get("CAPILLARY_PLUGIN_REGISTRY") == url else None
    if not public and not token and os.name != "nt" and creds.exists():
        if creds.is_symlink() or creds.stat().st_mode & 0o077:
            raise ValueError("Check private registry credential file permissions.")
        token = creds.read_text(encoding="ascii")
    request = Request(url)
    if public:
        # The public CDN rejects generic urllib traffic before it reaches the registry.
        version = (ROOT.parent / "VERSION").read_text(encoding="ascii").strip()
        spec.version(version)
        request.add_header("User-Agent", f"Capillary/{version} (+https://usecapillary.com)")
    if token:
        request.add_unredirected_header("Authorization", "Bearer " + token)
    with build_opener(_NoRedirect()).open(request, timeout=15) as response:
        return response.read(LIMIT + 1)


def _signed(item, key, namespace=NAMESPACE):
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "digest"
        path.write_text(item["sha256"], encoding="ascii")
        subprocess.run(["ssh-keygen", "-Y", "sign", "-n", namespace, "-f", str(Path(key).resolve()), str(path)],
                       check=True, stdout=subprocess.DEVNULL)
        return path.with_suffix(".sig").read_text(encoding="ascii")


def _verify(item, signers, namespace=NAMESPACE):
    signature = item.get("signature")
    if not isinstance(signature, str) or len(signature) > 8192:
        raise ValueError(f"Expected a signed plugin for {item['name']}.")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "package.sig"
        path.write_text(signature, encoding="ascii")
        result = subprocess.run(["ssh-keygen", "-Y", "verify", "-n", namespace,
                                 "-f", str(Path(signers).resolve()), "-I", item["name"], "-s", str(path)],
                                input=item["sha256"].encode("ascii"), capture_output=True)
        if result.returncode:
            raise ValueError(f"Untrusted package signature for {item['name']}.")


def _decode(raw, bundled=False):
    if len(raw) > LIMIT:
        raise ValueError("Plugin catalog exceeds 32 MiB.")
    data = spec.parse(raw.decode("utf-8"))
    if (not isinstance(data, dict) or set(data) != {"schema", "plugins", "advisories"}
            or type(data["schema"]) is not int or data["schema"] != 1
            or not isinstance(data["plugins"], list) or len(data["plugins"]) > 2048
            or not isinstance(data["advisories"], list)):
        raise ValueError("Invalid plugin registry catalog.")
    signers = None if bundled else os.environ.get("CAPILLARY_PLUGIN_SIGNERS")
    seen = set()
    for item in data["plugins"]:
        if not isinstance(item, dict):
            raise ValueError("Invalid plugin catalog entry.")
        expected = spec.entry(item.get("files"))
        identity = expected["name"], expected["version"]
        if identity in seen or any(item.get(k) != v for k, v in expected.items() if k != "verified"):
            raise ValueError(f"Duplicate or inconsistent metadata or SHA-256 for {identity[0]}@{identity[1]}.")
        if item.keys() - expected.keys() - {"signature"}:
            raise ValueError("Unexpected plugin metadata.")
        seen.add(identity)
        item["verified"] = bundled and identity[0].startswith("@capillary/") and item["repository"] == REPO
        if signers:
            _verify(item, signers)
            item["verified"] = True
    for warning in data["advisories"]:
        if (not isinstance(warning, dict) or set(warning) != {"name", "version", "message"}
                or not isinstance(warning["message"], str) or not warning["message"].isprintable()):
            raise ValueError("Invalid plugin security advisory.")
        spec.name(warning["name"])
        spec.version(warning["version"])
    return data


def catalog(source=None, pin=None):
    if pin is not None and not re.fullmatch("[0-9a-fA-F]{64}", pin):
        raise ValueError("Expected a catalog SHA-256 pin.")
    if source == "live":
        import plugin_live
        return plugin_live.catalog(pin)
    if source and "://" in str(source):
        if not pin:
            raise ValueError("Supply a trusted --sha256 pin for the HTTPS catalog.")
        spec.https(str(source))
        raw = _download(str(source))
    else:
        path = ROOT if source is None else Path(source)
        with (path / "catalog.json").open("rb") as f:
            raw = f.read(LIMIT + 1)
    if pin and hashlib.sha256(raw).hexdigest() != pin.lower():
        raise ValueError("Catalog SHA-256 mismatch.")
    data = _decode(raw, bundled=source is None)
    if source is None:
        retired = spec.parse((ROOT / "retired.json").read_bytes())
        _decode(_encode(dict(schema=1, plugins=[], advisories=retired)), bundled=True)
        reasons = {(r["name"], r["version"]): r["message"] for r in retired}
        for entry in data["plugins"]:
            reason = reasons.pop((entry["name"], entry["version"]), None)
            if reason:
                entry["retired"] = reason
        if reasons or len(retired) != sum("retired" in entry for entry in data["plugins"]):
            raise ValueError("Expected one retirement reason per known retired plugin version.")
    return data


def _encode(data):
    return (json.dumps(data, sort_keys=True, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def publish(path, files, key=None):
    dest = Path(path) / "catalog.json"
    item = spec.entry(files)
    if key:
        item["signature"] = _signed(item, key)
    dest.parent.mkdir(parents=True, exist_ok=True)
    lock = dest.with_suffix(".publishing")
    lock.mkdir()
    try:
        if dest.is_symlink():
            raise ValueError("Refusing a linked catalog.")
        data = catalog(dest.parent) if dest.exists() else {"schema": 1, "plugins": [], "advisories": []}
        if any(p["name"] == item["name"] and p["version"] == item["version"] for p in data["plugins"]):
            raise ValueError("Plugin version already exists. Bump the version before publishing.")
        data["plugins"].append(item)
        raw = _encode(data)
        _decode(raw)
        _atomic(dest, raw)
    finally:
        lock.rmdir()
    return item


def submit(files):
    item = spec.entry(files)
    ref = f"{item['name']}@{item['version']}"
    body = (f"Source {item['repository']}\nPackage SHA-256 {item['sha256']}\n"
            f"SDK {item['sdk']} · {', '.join(item['platforms'])} · {item['license']}\n"
            f"Permissions {', '.join(item['permissions']) or 'none declared'}\n\n"
            "Add the commit URL, maintainer details, scope ownership, usage, rationale for permissions, "
            "dependency changes and test results here. Do not include secrets.")
    return REPO + "/issues/new?" + urlencode({"template": "plugin.md", "title": "[Plugin] " + ref, "body": body})


def generate():
    packages = []
    for path in sorted((ROOT / "community").glob("*/*/*/plugin.json")):
        item = spec.entry(spec.read(path.parent))
        if path.parent.relative_to(ROOT / "community").as_posix() != item["name"][1:] + "/" + item["version"]:
            raise ValueError(f"Incorrect registry path for {item['name']}.")
        item["verified"] = item["name"].startswith("@capillary/") and item["repository"] == REPO
        packages.append(item)
    warnings = spec.parse((ROOT / "advisories.json").read_bytes())
    raw = _encode({"schema": 1, "plugins": packages, "advisories": warnings})
    _decode(raw, bundled=True)
    return raw


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Index reviewed source packages, without running them.")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    output = ROOT / "catalog.json"
    data = generate()
    if args.check:
        if data != output.read_bytes():
            raise SystemExit("Plugin catalog is stale. Run python3 tools/plugin_registry.py.")
    else:
        output.write_bytes(data)
    print("Catalog SHA-256", hashlib.sha256(data).hexdigest())
