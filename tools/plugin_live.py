"""Signed registry metadata and content-addressed downloads for reviewed plugins."""
import hashlib
import json
import os
import re
import time

import plugin_registry as registry
import plugin_spec as spec

BASE = "https://usecapillary.com/api/registry/"
IDENTITY = "registry@usecapillary.com"
NAMESPACE = "capillary-registry-v1"
LIFETIME = 180 * 86400


def _digest(payload):
    return {"name": IDENTITY, "sha256": hashlib.sha256(payload.encode("utf-8")).hexdigest()}


def sign(catalog, publishers, commit, key):
    """For maintainers. Source bodies and local publisher evidence stay out of the index."""
    entries = []
    for item in catalog["plugins"]:
        profile = publishers[item["name"].split("/")[0][1:]]
        entries.append({**{k: v for k, v in item.items() if k not in ("files", "verified")},
                        "publisher": {k: profile[k] for k in ("login", "id")}})
    payload = registry._encode(dict(schema=1, issued=int(time.time()), commit=commit,
                                    plugins=entries, advisories=catalog["advisories"])).decode("utf-8")
    signature = registry._signed(_digest(payload), key, namespace=NAMESPACE)
    return registry._encode(dict(payload=payload, signature=signature))


def decode(raw, signers=None):
    if len(raw) > registry.LIMIT:
        raise ValueError("Live registry exceeds 32 MiB.")
    envelope = spec.parse(raw.decode("utf-8"))
    if not isinstance(envelope, dict) or not isinstance(envelope.get("payload"), str):
        raise ValueError("Expected a signed registry.")
    payload = envelope["payload"]
    registry._verify(dict(_digest(payload), signature=envelope.get("signature")),
                     signers or registry.ROOT / "signers.txt", namespace=NAMESPACE)
    data = spec.parse(payload)
    now = time.time()
    if (not isinstance(data, dict) or data.get("schema") != 1 or type(data.get("issued")) is not int
            or not now - LIFETIME <= data["issued"] <= now + 300
            or not re.fullmatch("[0-9a-f]{40}", str(data.get("commit")))
            or not isinstance(data.get("plugins"), list) or len(data["plugins"]) > 2048):
        raise ValueError("Invalid or expired signed plugin index. Check your clock or use the bundled catalog.")
    registry._decode(registry._encode(dict(schema=1, advisories=data.get("advisories"), plugins=[])))
    seen = set()
    for item in data["plugins"]:
        if not isinstance(item, dict):
            raise ValueError("Expected plugin metadata.")
        spec.manifest({k: v for k, v in item.items() if k not in {"publisher", "retired", "sha256", "size"}})
        identity = item["name"], item["version"]
        profile = item.get("publisher")
        if (identity in seen or not re.fullmatch("[a-f0-9]{64}", str(item.get("sha256")))
                or type(item.get("size")) is not int or not 0 < item["size"] <= spec.MAX_BYTES
                or not isinstance(profile, dict) or type(profile.get("id")) is not int or profile["id"] <= 0
                or not isinstance(profile.get("login"), str) or not re.fullmatch("[a-zA-Z0-9-]{1,39}", profile["login"])
                or ("retired" in item and (not isinstance(item["retired"], str) or not item["retired"]
                                           or not item["retired"].isprintable()))):
            raise ValueError("Invalid signed plugin metadata.")
        seen.add(identity)
        item["verified"] = True
    return data


def catalog(pin=None):
    if os.environ.get("CAPILLARY_PLUGIN_SIGNERS"):
        raise ValueError("The live registry uses its own signing policy. Use a pinned catalog with your signers.")
    raw = registry._download(BASE + "index.json", public=True)
    if pin and hashlib.sha256(raw).hexdigest() != pin.lower():
        raise ValueError("Catalog SHA-256 mismatch.")
    return decode(raw)


def fetch(record):
    # Only a digest from the validated index can select a source. Never follow a package URL.
    digest = record["sha256"]
    if not re.fullmatch("[a-f0-9]{64}", digest):
        raise ValueError("Invalid package digest.")
    raw = registry._download(BASE + "sources/" + digest, public=True)
    if len(raw) > registry.LIMIT:
        raise ValueError("Plugin download exceeds 32 MiB.")
    files = spec.parse(raw.decode("utf-8"))
    if {**spec.validate(files), "sha256": spec.digest(files)} != record:
        raise ValueError("Downloaded plugin differs from the reviewed manifest or SHA-256.")
    return files
