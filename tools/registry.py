"""Browse and install reviewed, content-pinned Blood source packages."""
import hashlib
import http.client
import json
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

import plugins
import windows

INDEX = Path(__file__).resolve().parents[1] / "registry/index.json"
MAX_FILE = 1024 * 1024
MAX_PACKAGE = 4 * MAX_FILE
DIGEST = re.compile(r"[0-9a-f]{64}")
NAME = re.compile(r"[a-z][a-z0-9_]{0,62}")
VERSION = re.compile(r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}")


def commands(commands):
    command = commands.add_parser("registry", help="browse and install trusted Blood packages")
    actions = command.add_subparsers(required=True)
    for name, action in (("list", catalog), ("install", install), ("verify", verify)):
        parser = actions.add_parser(name)
        parser.add_argument("--index", help="local index.json or HTTPS URL (defaults to the bundled registry)")
        parser.add_argument("--sha256", help="pin the index bytes (required for HTTPS)")
        parser.set_defaults(registry_action=action)
        if name == "list":
            parser.add_argument("--json", action="store_true")
        else:
            parser.add_argument("package", help="exact NAME@VERSION")
            parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
            if name == "install":
                parser.add_argument("--trust", action="store_true", help="confirm you trust this package's source")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def read(stream, expected, label):
    import cli

    data = stream.read(MAX_FILE + 1)
    if len(data) > MAX_FILE:
        raise cli.Problem(f"Registry file exceeds 1 MiB: {label}")
    if expected and hashlib.sha256(data).hexdigest() != expected:
        raise cli.Problem(f"SHA-256 mismatch for {label}.")
    return data


def local(root, path, expected):
    import cli

    source = cli.local(root, path)
    if not source.is_file():
        raise cli.Problem(f"Expected a regular file: {source}")
    with source.open("rb") as stream:
        return read(stream, expected, path)


def source(args):
    import cli

    if args.sha256 is not None and not DIGEST.fullmatch(args.sha256):
        raise cli.Problem("--sha256 needs a lowercase SHA-256 digest.")
    if args.index and "://" in args.index:
        url = urlsplit(args.index)
        if (url.scheme != "https" or not url.hostname or url.username is not None or url.query
                or url.fragment or not url.path.endswith("/index.json") or "\\" in args.index
                or any(c.isspace() or not c.isprintable() for c in args.index)):
            raise cli.Problem("Use a local index file or an HTTPS URL ending in /index.json without credentials.")
        if not args.sha256:
            raise cli.Problem("Pin HTTPS registries with --sha256 from a trusted source.")
        base = args.index.rsplit("/", 1)[0]
        client = build_opener(NoRedirect())

        def fetch(path, expected):
            try:
                with client.open(f"{base}/{path}", timeout=15) as response:
                    if response.status != 200:
                        raise cli.Problem(f"Expected HTTP 200 for {path}.")
                    return read(response, expected, path)
            except (OSError, http.client.HTTPException) as error:
                raise cli.Problem(f"Could not fetch registry file {path}: {error}") from error

        return fetch("index.json", args.sha256), fetch

    index = Path(args.index).expanduser() if args.index else INDEX
    root = index.parent.resolve()
    return local(root, index.name, args.sha256), lambda path, digest: local(root, path, digest)


def unique(pairs):
    import cli

    result = {}
    for key, value in pairs:
        if key in result:
            raise cli.Problem("Duplicate key in registry JSON.")
        result[key] = value
    return result


def registry(args):
    import cli

    data, fetch = source(args)
    try:
        index = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError) as error:
        raise cli.Problem("Invalid registry JSON.") from error
    if (not isinstance(index, dict) or set(index) != {"format", "packages"}
            or type(index["format"]) is not int or index["format"] != 1 or not isinstance(index["packages"], list)):
        raise cli.Problem("Expected a format 1 registry with a packages array.")
    entries = {}
    for entry in index["packages"]:
        if not isinstance(entry, dict) or set(entry) != {"name", "version", "description", "files"}:
            raise cli.Problem("Each entry needs name, version, description and files.")
        name, version, description, files = (entry[k] for k in ("name", "version", "description", "files"))
        if (not isinstance(name, str) or not NAME.fullmatch(name) or not windows.valid_component(name)
                or name in {"app", "capillary", "bridge", "inspector", "std"}
                or not isinstance(version, str) or not VERSION.fullmatch(version)
                or not isinstance(description, str) or not description.isprintable() or not 1 <= len(description) <= 240):
            raise cli.Problem("Invalid registry package name, version or description.")
        key = f"{name}@{version}"
        if key in entries:
            raise cli.Problem(f"Duplicate registry package {key}.")
        if not isinstance(files, dict) or "package.blood" not in files or not 2 <= len(files) <= 64:
            raise cli.Problem(f"Expected package.blood and 1–63 source files for {key}.")
        for filename, digest in files.items():
            if (not re.fullmatch(r"[a-z][a-z0-9_]{0,62}\.blood", filename)
                    or not windows.valid_component(filename) or filename == "workspace.blood"
                    or not isinstance(digest, str) or not DIGEST.fullmatch(digest)):
                raise cli.Problem(f"Expected flat .blood filenames and lowercase SHA-256 digests for {key}.")
        entries[key] = entry
    return entries, fetch


def catalog(args):
    entries, _ = registry(args)
    if args.json:
        print(json.dumps({"format": 1, "packages": list(entries.values())}, indent=2))
    else:
        for key, entry in entries.items():
            print(f"{key}  {entry['description']}")


def select(args):
    import cli

    entries, fetch = registry(args)
    if args.package not in entries:
        raise cli.Problem("Choose an exact NAME@VERSION from capillary registry list.")
    return entries[args.package], fetch


def contents(entry, fetch):
    import cli

    files = {}
    total = 0
    for filename, digest in entry["files"].items():
        data = fetch(filename, digest)
        total += len(data)
        if total > MAX_PACKAGE:
            raise cli.Problem("Registry package exceeds 4 MiB.")
        data.decode("utf-8")
        files[filename] = data
    # Restrict v1 to self-contained libraries with an unambiguous package identity.
    name, version = entry["name"], re.escape(entry["version"])
    manifest = rf'\s*Package\s*\{{\s*name\s*:\s*"{name}"\s*,\s*version\s*:\s*"{version}"\s*\}}\s*'
    if not re.fullmatch(manifest, files["package.blood"].decode("utf-8")):
        raise cli.Problem("Expected package.blood with only the indexed name and version, in that order.")
    return files


def install(args):
    import cli

    if not args.trust:
        raise cli.Problem("Review the Blood source first. Pass --trust to register code you trust.")
    entry, fetch = select(args)
    name = entry["name"]
    prefix = f"{name}/{entry['version']}/"
    files = contents(entry, lambda filename, digest: fetch(prefix + filename, digest))
    project = args.project.resolve()
    relative = f"lib/{name}"
    with cli.locked(project):
        config = cli.config_for(project)
        target = cli.local(project, relative)
        if target.exists():
            raise cli.Problem(f"Refusing to overwrite {relative}.")
        manifest = project / "capillary.json"
        with tempfile.TemporaryDirectory(dir=project) as tmp:
            stage = Path(tmp) / relative
            stage.mkdir(parents=True)
            for filename, data in files.items():
                (stage / filename).write_bytes(data)
            # Check the complete staged package, including frontend separation,
            # before making any source visible in the project.
            hint = plugins.package(config, Path(tmp), relative, True)
            cli.validate(config)
            updated = Path(tmp) / manifest.name
            updated.write_text(json.dumps(config, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            shutil.copymode(manifest, updated)
            target.parent.mkdir(exist_ok=True)
            stage.rename(target)
            try:
                updated.replace(manifest)
            except BaseException:
                target.rename(stage)
                raise
    print(f"Installed {args.package} in {relative}.\n" + hint.replace("PACKAGE_NAME", name))


def verify(args):
    import cli

    entry, _ = select(args)
    project = args.project.resolve()
    relative = "lib/" + entry["name"]
    with cli.locked(project):
        if relative not in cli.config_for(project).get("packages", []):
            raise cli.Problem(f"{relative} is not registered in this project.")
        target = cli.local(project, relative)
        if {file.name for file in target.iterdir()} != set(entry["files"]):
            raise cli.Problem(f"Unexpected or missing files in {relative}.")
        contents(entry, lambda filename, digest: local(target, filename, digest))
    print(f"Verified {args.package} in {relative}.")
