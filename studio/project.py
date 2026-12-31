"""Read-only inventory. Opening a project never executes its code."""
import base64
import json

import cli
import database
import publishing

CHANNELS = ("stable", "beta", "nightly")
PLUGINS = ("sqlite", "fs", "secure", "notifications", "single-instance")


def local_file(root, name, limit):
    path = cli.local(root, name)
    if not path.is_file() or path.stat().st_size > limit:
        raise ValueError(f"Missing or oversized {name}")
    with path.open("rb") as stream:
        return stream.read(limit + 1)


def sources(root, config):
    groups = {"Blood": [0, 0], "JavaScript": [0, 0], "Styles": [0, 0],
              "Markup": [0, 0], "Assets": [0, 0]}
    kinds = {".blood": "Blood", ".js": "JavaScript", ".mjs": "JavaScript",
             ".css": "Styles", ".html": "Markup", ".htm": "Markup"}
    seen = set()
    stack = [cli.local(root, name) for name in
             ("src", config.get("frontend", "web"), *config.get("packages", []))]
    while stack:
        path = stack.pop()
        if path in seen:
            continue
        seen.add(path)
        if len(seen) > 20000:
            raise ValueError("Source inventory exceeds 20,000 entries.")
        if cli.linked(path):
            raise ValueError("Source inventory contains a link.")
        if path.is_dir():
            stack.extend(p for p in path.iterdir() if not p.name.startswith("."))
        elif path.is_file():
            row = groups[kinds.get(path.suffix.lower(), "Assets")]
            row[0] += 1
            row[1] += path.stat().st_size
        else:
            raise ValueError("Source or frontend directory missing.")
    return [dict(label=k, count=c, size=s) for k, (c, s) in groups.items() if c]


def bundle_size(path):
    size = 0
    pending = [path]
    for _ in range(20000):
        if not pending:
            return size
        entry = pending.pop()
        if cli.linked(entry):
            return None
        if entry.is_file():
            size += entry.stat().st_size
        elif entry.is_dir():
            pending.extend(entry.iterdir())
    return None


def artifacts(root):
    rows = []
    paths = [("release", "Local"), ("dev", "Development"), ("smoke", "Smoke test")]
    paths.extend(("distribution" + ("" if c == "stable" else "/" + c), c.title()) for c in CHANNELS)
    for folder, label in paths:
        directory = cli.local(root, ".capillary/" + folder)
        if not directory.is_dir():
            continue
        for path in directory.iterdir():
            if path.name.startswith(".") or cli.linked(path):
                continue
            if path.is_dir() and folder in ("release", "dev", "smoke"):
                kind = "Application"
            elif path.is_file() and path.name.endswith((".zip", ".tar.gz", ".dmg", ".msix")):
                kind = "Archive"
            elif path.is_file() and folder.startswith("distribution") and path.suffix in (".xml", ".appinstaller", ".delta"):
                kind = "Update"
            elif path.is_file() and folder.startswith("distribution") and path.suffix == ".json":
                kind = "Receipt"
            else:
                continue
            info = path.stat()
            rows.append(dict(name=path.name, channel=label, kind=kind,
                             modified=int(info.st_mtime), size=bundle_size(path) if path.is_dir() else info.st_size))
    return sorted(rows, key=lambda row: row["modified"], reverse=True)[:100]


def release_receipts(root, config):
    """Check the current host's receipt structure and expected files, without forwarding its contents."""
    target = {"macos": "macos-arm64", "windows": "windows-x64"}.get(cli.SYSTEM)
    if not target:
        return {}
    result = {}
    filename = f"{config['name']}-{config['version']}-{target}.json"
    for channel in CHANNELS:
        folder = ".capillary/distribution/" + ("" if channel == "stable" else channel + "/")
        try:
            if not cli.local(root, folder + filename).exists():
                continue
            receipt = json.loads(local_file(root, folder + filename, 256 * 1024))
            publishing.validate_receipt(receipt, config, channel)
            if receipt["platform"] != cli.SYSTEM:
                raise ValueError("Wrong host.")
            present = all(cli.local(root, folder + name).is_file() for name in receipt["sha256"])
            result[channel] = "Files present" if present else "Missing files"
        except (OSError, ValueError, TypeError, RecursionError, cli.Problem):
            result[channel] = "Check receipt"
    return result


def database_summary(root):
    # Bound the SDK's offline metadata read, including migrations.
    path = cli.local(root, "db/database.json")
    if not path.exists():
        return {"configured": False}
    directory = cli.local(root, "db/migrations")
    size = path.stat().st_size
    if directory.is_dir():
        for i, item in enumerate(directory.iterdir()):
            if i >= 256 or cli.linked(item):
                raise ValueError("Database inventory contains a link or more than 256 migrations.")
            size += item.stat().st_size
    if size > 1024 * 1024:
        raise ValueError("Database configuration and migrations exceed 1 MiB.")
    summary = database.report(root)
    if len(summary["statements"]) > 512:
        raise ValueError("Database inventory exceeds 512 named statements.")
    return summary


def inspect(root):
    if root.resolve() != root or not root.is_dir():
        raise ValueError("The project folder moved or is linked.")
    config = cli.validate(json.loads(local_file(root, "capillary.json", 65536).decode("utf-8")))
    result = dict(config=config, path=str(root), icon="", files=[], builds=[], warnings=[])
    if config.get("icon", "").endswith(".png"):
        try:
            png = local_file(root, config["icon"], 384 * 1024)
            if png.startswith(b"\x89PNG\r\n\x1a\n") and png[16:24] == b"\x00\x00\x04\x00" * 2:
                result["icon"] = "data:image/png;base64," + base64.b64encode(png).decode()
        except (OSError, ValueError, cli.Problem):
            pass  # Optional preview only. A full-size icon may exceed the bridge budget.
    for field, read in (("files", lambda: sources(root, config)), ("builds", lambda: artifacts(root)),
                        ("receipts", lambda: release_receipts(root, config)), ("db", lambda: database_summary(root))):
        try:
            result[field] = read()
        except (OSError, ValueError, TypeError, RecursionError, cli.Problem) as exc:
            result["warnings"].append(str(exc)[:300])
    return result
