"""Browse and install content-pinned source packages, plugins and project templates."""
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

KINDS = ("package", "plugin", "template")
PLATFORMS = ("macos", "windows", "linux")
TEMPLATE_REQUIRED = {"capillary.json", "src/package.blood", "src/main.blood", "web/index.html", "tests/smoke.js"}
TEMPLATE_FILE = re.compile(r"capillary\.json|README\.md|tests/smoke\.js|src/[a-z][a-z0-9_]*\.blood"
                           r"|web/[a-z][a-z0-9_-]*\.(?:css|html|js)")


def commands(commands):
    command = commands.add_parser("registry", help="browse trusted plugins, community templates and Blood packages")
    actions = command.add_subparsers(required=True)
    for name, action in (("list", catalog), ("install", install), ("verify", verify), ("new", create), ("check", check)):
        parser = actions.add_parser(name, help=action.__doc__)
        parser.add_argument("--index", help="local index.json or HTTPS URL (defaults to the bundled registry)")
        parser.add_argument("--sha256", help="pin the index bytes (required for HTTPS)")
        parser.set_defaults(registry_action=action)
        if name == "list":
            parser.add_argument("--kind", choices=KINDS)
            parser.add_argument("--json", action="store_true")
        elif name != "check":
            parser.add_argument("package", help="exact NAME@VERSION")
            if name == "new":
                parser.add_argument("project", type=Path)
                parser.add_argument("--id", help="reverse DNS application ID")
                parser.add_argument("--name", help="display name (default: directory name)")
            else:
                parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
            if name == "install":
                options = parser.add_mutually_exclusive_group()
                options.add_argument("--host", help="exact HTTPS hostname for auth")
                options.add_argument("--menu", action="append", help="declared tray menu ID (repeatable)")
            if name in ("install", "new"):
                parser.add_argument("--trust", action="store_true", help="confirm you reviewed and trust this source")
    parser = actions.add_parser("template-entry", help=template_entry.__doc__)
    parser.add_argument("directory", type=Path, help="path ending in NAME/VERSION")
    parser.add_argument("--author", required=True)
    parser.add_argument("--description", required=True)
    parser.add_argument("--platform", action="append", choices=PLATFORMS, required=True)
    parser.set_defaults(registry_action=template_entry)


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


def validate_entry(kind, entry):
    import cli

    fields = {"name", "version", "description", "files"}
    if kind == "plugin":
        fields.update(("settings", "permissions", "platforms"))
    elif kind == "template":
        fields.update(("author", "platforms"))
    if not isinstance(entry, dict) or set(entry) != fields:
        raise cli.Problem(f"Expected {kind} fields: {', '.join(sorted(fields))}.")
    name, version, description, files = (entry[k] for k in ("name", "version", "description", "files"))
    if (not isinstance(name, str) or not NAME.fullmatch(name) or not windows.valid_component(name)
            or name in {"app", "capillary", "bridge", "inspector", "std"}
            or not isinstance(version, str) or not VERSION.fullmatch(version)
            or not isinstance(description, str) or not description.isprintable() or not 1 <= len(description) <= 240):
        raise cli.Problem(f"Invalid registry {kind} name, version or description.")
    key = f"{name}@{version}"
    if kind != "package":
        platforms = entry["platforms"]
        if (not isinstance(platforms, list) or not platforms or any(p not in PLATFORMS for p in platforms)
                or len(set(platforms)) != len(platforms)):
            raise cli.Problem(f"Invalid platforms for {key}.")
    if not isinstance(files, dict) or not 1 <= len(files) <= 64:
        raise cli.Problem(f"Expected 1–64 files for {key}.")
    for path, digest in files.items():
        if (not isinstance(digest, str) or not DIGEST.fullmatch(digest)
                or not windows.valid_component(path.split("/")[-1])):
            raise cli.Problem(f"Invalid file or SHA-256 for {key}.")
    if kind == "package":
        if "package.blood" not in files or len(files) < 2:
            raise cli.Problem(f"Expected package.blood and 1–63 source files for {key}.")
        if any(not re.fullmatch(r"[a-z][a-z0-9_]{0,62}\.blood", path) or path == "workspace.blood" for path in files):
            raise cli.Problem(f"Expected flat .blood filenames for {key}.")
    elif kind == "plugin":
        # An index can describe an integration, never choose extra privileges.
        required = [plugins.BUILTINS[k] for k in plugins.INTEGRATIONS.get(name, ())]
        if (not required or set(files) != {"index.js"}
                or entry["settings"] != [f"{section}.{setting}" for section, setting, _ in required]
                or entry["permissions"] != [grant for _, _, grant in required if grant]):
            raise cli.Problem(f"Unknown plugin or incorrect files, settings or permissions for {key}.")
    else:
        if not isinstance(entry["author"], str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}", entry["author"]):
            raise cli.Problem(f"Expected a GitHub username for {key}.")
        if (not TEMPLATE_REQUIRED.issubset(files) or any(not TEMPLATE_FILE.fullmatch(path)
                or path == "src/workspace.blood" or len(path) > 100 for path in files)):
            raise cli.Problem(f"Unexpected or missing template files for {key}. See docs/registry.md.")
    return key


def registry(args):
    import cli

    data, fetch = source(args)
    try:
        index = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError) as error:
        raise cli.Problem("Invalid registry JSON.") from error
    if not isinstance(index, dict) or type(index.get("format")) is not int or index["format"] not in (1, 2):
        raise cli.Problem("Expected a format 1 or 2 registry.")
    kinds = KINDS if index["format"] == 2 else ("package",)
    if set(index) != {"format", *(kind + "s" for kind in kinds)}:
        raise cli.Problem("Invalid registry fields for this format.")
    seen = set()
    for kind in kinds:
        entries = index[kind + "s"]
        if not isinstance(entries, list):
            raise cli.Problem(f"Expected an array of {kind}s.")
        for entry in entries:
            key = validate_entry(kind, entry)
            if key in seen:
                raise cli.Problem(f"Duplicate registry entry {key}.")
            seen.add(key)
    return index, fetch


def catalog(args):
    """List reviewed sources and the settings each plugin enables."""
    index, _ = registry(args)
    for kind in KINDS:
        if args.kind and args.kind != kind and kind + "s" in index:
            index[kind + "s"] = []
        if args.json:
            continue
        for entry in index.get(kind + "s", []):
            print(f"{kind:8} {entry['name']}@{entry['version']}  {entry['description']}")
            if kind == "plugin":
                grant = ", ".join(entry["permissions"]) or "app-wide"
                options = {"auth": "  --host HOST", "tray": "  --menu ID"}.get(entry["name"], "")
                print("         " + ", ".join(entry["settings"]) + "  " + grant + options)
            if kind != "package":
                print("         " + ", ".join(entry["platforms"]))
    if args.json:
        print(json.dumps(index, indent=2))


def select(args, kinds):
    import cli

    index, fetch = registry(args)
    for kind in kinds:
        for entry in index.get(kind + "s", []):
            if args.package == f"{entry['name']}@{entry['version']}":
                return kind, entry, fetch
    raise cli.Problem(f"Choose an exact {' or '.join(kinds)} NAME@VERSION from capillary registry list.")


def contents(kind, entry, fetch):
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
    if kind == "package":
        name, version = entry["name"], re.escape(entry["version"])
        manifest = rf'\s*Package\s*\{{\s*name\s*:\s*"{name}"\s*,\s*version\s*:\s*"{version}"\s*\}}\s*'
        if not re.fullmatch(manifest, files["package.blood"].decode("utf-8")):
            raise cli.Problem("Expected package.blood with only the indexed name and version, in that order.")
    elif kind == "template":
        config = cli.validate(json.loads(files["capillary.json"].decode("utf-8"), object_pairs_hook=unique))
        if config.get("renderer") == "native" or config.get("frontend", "web") != "web":
            raise cli.Problem("Community templates need a web renderer with the web/ frontend.")
    return files


def download(kind, entry, fetch):
    prefix = "" if kind == "package" else kind + "s/"
    prefix += f"{entry['name']}/{entry['version']}/"
    return contents(kind, entry, lambda filename, digest: fetch(prefix + filename, digest))


def check(args):
    """Check every indexed source and manifest without executing code."""
    index, fetch = registry(args)
    for kind in KINDS:
        for entry in index.get(kind + "s", []):
            download(kind, entry, fetch)
            print(f"Checked {kind} {entry['name']}@{entry['version']}.")


def location(kind, config, name):
    if kind == "package":
        return f"lib/{name}"
    return f"{config.get('frontend', 'web')}/capillary-plugins/{name}"


def install(args):
    """Install an exact plugin or Blood package into an existing project."""
    import cli

    if not args.trust:
        raise cli.Problem("Review the source first. Pass --trust to register code you trust.")
    kind, entry, fetch = select(args, ("plugin", "package"))
    name = entry["name"]
    if args.host is not None and (kind != "plugin" or name != "auth" or not args.host):
        raise cli.Problem("Use --host HOST only with the auth plugin.")
    if args.host and len(args.host) > 240:
        raise cli.Problem("Choose an auth host of at most 240 characters for the credential store.")
    if args.menu and (kind != "plugin" or name != "tray"):
        raise cli.Problem("Use --menu ID only with the tray plugin.")
    files = download(kind, entry, fetch)
    project = args.project.resolve()
    with cli.locked(project):
        config = cli.config_for(project)
        relative = location(kind, config, name)
        target = cli.local(project, relative)
        if target.exists():
            raise cli.Problem(f"Refusing to overwrite {relative}.")
        manifest = project / "capillary.json"
        with tempfile.TemporaryDirectory(dir=project) as tmp:
            stage = Path(tmp) / relative
            stage.mkdir(parents=True)
            for filename, data in files.items():
                (stage / filename).write_bytes(data)
            if kind == "package":
                hint = plugins.package(config, Path(tmp), relative, True).replace("PACKAGE_NAME", name)
            else:
                hints = []
                for builtin in plugins.INTEGRATIONS[name]:
                    hosts = [args.host] if builtin == "http" and args.host else None
                    hints.append(plugins.builtin(config, builtin, True, hosts=hosts, menus=args.menu))
                hint = "\n".join(hints) + f"\nImport ./capillary-plugins/{name}/index.js from your frontend."
            cli.validate(config)
            updated = Path(tmp) / manifest.name
            updated.write_text(json.dumps(config, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            shutil.copymode(manifest, updated)
            target.parent.mkdir(parents=True, exist_ok=True)
            stage.rename(target)
            try:
                updated.replace(manifest)
            except BaseException:
                target.rename(stage)
                raise
    print(f"Installed {args.package} in {relative}.\n" + hint)


def verify(args):
    """Check installed source integrity and required manifest settings."""
    import cli

    kind, entry, _ = select(args, ("plugin", "package"))
    project = args.project.resolve()
    with cli.locked(project):
        config = cli.config_for(project)
        relative = location(kind, config, entry["name"])
        if kind == "package" and relative not in config.get("packages", []):
            raise cli.Problem(f"{relative} is not registered in this project.")
        for setting in entry.get("settings", []):
            section, key = setting.split(".")
            if not config.get(section, {}).get(key):
                raise cli.Problem(f"Required setting {setting} is disabled.")
        target = cli.local(project, relative)
        if not target.is_dir() or {file.name for file in target.iterdir()} != set(entry["files"]):
            raise cli.Problem(f"Unexpected or missing files in {relative}.")
        contents(kind, entry, lambda filename, digest: local(target, filename, digest))
    print(f"Verified {args.package} in {relative}.")


def create(args):
    """Create a new project from a reviewed community template."""
    import cli

    if not args.trust:
        raise cli.Problem("Review the complete template first. Pass --trust to use it.")
    kind, entry, fetch = select(args, ("template",))
    dest = args.project.absolute()
    if cli.SYSTEM == "windows" and not windows.valid_component(dest.name):
        raise cli.Problem(f"Invalid Windows project directory: {dest}")
    if dest.exists() or cli.linked(dest):
        raise cli.Problem(f"Refusing to overwrite {dest}.")
    files = download(kind, entry, fetch)
    config = json.loads(files["capillary.json"])
    original = config["name"]
    name = args.name or dest.name
    slug = re.sub("[^a-z0-9-]", "", name.lower())
    if not slug or not slug[0].isalpha():
        slug = "app" + slug
    config.update(name=name, id=args.id or f"local.capillary.{slug}", version="0.1.0")
    cli.validate(config)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        stage = Path(tmp) / "app"
        for filename, data in files.items():
            path = stage / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            if filename == "capillary.json":
                data = (json.dumps(config, indent=2) + "\n").encode()
            elif filename == "src/main.blood":
                data = data.replace(f'title: "{original}"'.encode(), f'title: "{name}"'.encode())
            elif filename == "web/index.html":
                data = data.replace(f"<title>{original}</title>".encode(), f"<title>{name}</title>".encode())
            path.write_bytes(data)
        cli.write_types(stage)
        (stage / ".gitignore").write_text(".capillary/\n.DS_Store\n")
        stage.rename(dest)
    print(f"Created {dest} from {args.package}. Run capillary inspect and capillary smoke in the project.")


def template_entry(args):
    """Print a hashed community template entry for review in a pull request."""
    import cli

    if cli.linked(args.directory):
        raise cli.Problem("Templates must not contain links.")
    root = args.directory.resolve()
    files = {}
    for file in sorted(root.rglob("*")):
        path = file.relative_to(root).as_posix()
        if cli.linked(file):
            raise cli.Problem("Templates must not contain links.")
        if file.is_dir() and path in ("src", "web", "tests"):
            continue
        if not TEMPLATE_FILE.fullmatch(path) or len(files) >= 64:
            raise cli.Problem(f"Unexpected template path or too many files: {path}")
        files[path] = hashlib.sha256(local(root, path, None)).hexdigest()
    entry = {"name": root.parent.name, "version": root.name, "description": args.description,
             "author": args.author, "platforms": args.platform, "files": files}
    validate_entry("template", entry)
    contents("template", entry, lambda filename, digest: local(root, filename, digest))
    print(json.dumps(entry, indent=2))
