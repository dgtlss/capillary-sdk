"""Resolve scoped plugins, review changes and verify offline project sources."""
import json
from pathlib import Path
import re
import shutil
import stat
import sys
import tempfile

import cli
import plugin_spec as spec

MAX_LOCK_BYTES = 4 * 1024 * 1024


def source_options(parser):
    parser.add_argument("--registry", help="live for the signed public registry, local directory or pinned HTTPS URL")
    parser.add_argument("--sha256", help="catalog SHA-256 pin (required for HTTPS)")


def install_options(parser):
    source_options(parser)
    parser.add_argument("--trust", action="store_true", help="confirm review of all selected source and dependencies")
    parser.add_argument("--dry-run", action="store_true", help="show the proposed changes without applying them")


def commands(commands):
    for action in (search, install, update, outdated, audit):
        parser = commands.add_parser(action.__name__, help=action.__doc__)
        parser.set_defaults(plugin_action=action)
        if action == search:
            parser.add_argument("query", nargs="?", default="")
            parser.add_argument("--platform", choices=("linux", "macos", "windows"))
            parser.add_argument("--category")
            parser.add_argument("--verified", action="store_true")
        else:
            if action in (install, update):
                parser.add_argument("target", nargs="?", help="optional @scope/name or project directory")
            parser.add_argument("project", type=Path, nargs="?", help="project directory (default: current directory)")
        if action in (install, update):
            install_options(parser)
        else:
            source_options(parser)
            parser.add_argument("--json", action="store_true")
        if action == install:
            parser.add_argument("--locked", action="store_true", help="require the committed lock and restore exact sources")
        if action == audit:
            parser.add_argument("--strict", action="store_true", help="also fail for unverified publishers or untracked plugin paths")


def _catalog(args):
    import plugin_registry

    return plugin_registry.catalog(args.registry, args.sha256)


def search(args):
    """Search registry plugins by name, description or category."""
    results = []
    for item in _catalog(args)["plugins"]:
        if item.get("retired"):
            continue
        fields = " ".join(item[key] for key in ("name", "title", "description", "category")).casefold()
        if (args.query.casefold() not in fields or (args.platform and args.platform not in item["platforms"])
                or (args.category and args.category.casefold() != item["category"].casefold())
                or (args.verified and not item["verified"])):
            continue
        results.append({k: v for k, v in item.items() if k != "files"})
    results.sort(key=lambda item: spec.version(item["version"]), reverse=True)
    results.sort(key=lambda item: item["name"])
    if args.json:
        print(json.dumps(results, indent=2))
        return
    for item in results:
        print(f"{item['name']}@{item['version']} ({_publisher(item)})  {item['description']}")
        print(f"  {', '.join(item['platforms'])} · SDK {item['sdk']} · permissions {_permissions(item)}")
    if not results:
        print("No matching plugins.")


def _publisher(item):
    return "verified" if item["verified"] else "unverified"


def _permissions(item):
    return ", ".join(item["permissions"]) or "none declared"


def _requirements(roots):
    if not isinstance(roots, dict):
        raise ValueError("'plugins' must map scoped names to version requirements.")
    for name, constraint in roots.items():
        spec.name(name)
        spec.requirement(constraint)
    return roots


def validate(config):
    """Validate plugin requirements independently of installed sources."""
    roots = _requirements(config.get("plugins", {}))
    if roots:
        paths = [config.get("frontend", "web"), *config.get("packages", [])]
        if any(path.split("/")[0].casefold() == "capillary_plugins" for path in paths):
            raise ValueError("Keep the frontend and local packages outside capillary_plugins.")


def _order(roots, records):
    """Check every edge, including edges to an already visited shared dependency."""
    result = []
    seen = set()
    visiting = set()

    def visit(name, constraint):
        if name in visiting:
            raise ValueError(f"Plugin dependency cycle at {name}.")
        if name not in records or (constraint and not spec.matches(records[name]["version"], constraint)):
            raise ValueError(f"Missing or incompatible plugin {name}@{constraint}.")
        if name in seen:
            return
        visiting.add(name)
        for child, required in sorted(records[name]["dependencies"].items()):
            visit(child, required)
        visiting.remove(name)
        seen.add(name)
        result.append(name)

    for name, constraint in sorted(roots.items()):
        visit(name, constraint)
    return result


def _read_lock(project):
    path = cli.local(project, "capillary.lock")
    if not path.exists():
        return {}, {}, None
    if not path.is_file() or path.stat().st_size > MAX_LOCK_BYTES:
        raise ValueError("Expected a regular capillary.lock up to 4 MiB.")
    raw = path.read_bytes()
    try:
        data = spec.parse(raw.decode("utf-8"))
        if (not isinstance(data, dict) or set(data) != {"schema", "roots", "plugins"}
                or type(data["schema"]) is not int or data["schema"] != 1 or not isinstance(data["plugins"], dict)):
            raise ValueError("Expected schema 1, roots and plugins.")
        roots = _requirements(data["roots"])
        records = data["plugins"]
        for name, record in records.items():
            spec.name(name)
            if (not isinstance(record, dict) or record.get("name") != name
                    or not isinstance(record.get("sha256"), str) or not re.fullmatch("[a-f0-9]{64}", record["sha256"])):
                raise ValueError(f"Invalid locked record for {name}.")
            spec.manifest({k: v for k, v in record.items() if k != "sha256"})
        if len(_order(roots, records)) != len(records):
            raise ValueError("Unexpected plugins outside the dependency graph.")
    except (ValueError, RecursionError) as error:
        raise ValueError(f"Invalid capillary.lock: {error}") from error
    return roots, records, raw


def _path(project, name):
    spec.name(name)
    return cli.local(project, "capillary_plugins/" + name[1:])


def _record(files):
    return {**spec.validate(files), "sha256": spec.digest(files)}


def _verify(path, record):
    # An author's source reader may ignore dotfiles. Never delete such files
    # or untracked directories when replacing an installed package.
    def scan(folder):
        if not folder.is_dir():
            raise ValueError(f"Expected a plugin directory at {folder}.")
        if len(folder.relative_to(path).parts) > 8:
            raise ValueError("Excessive plugin directory depth.")
        for child in folder.iterdir():
            info = child.lstat()
            if cli.is_link(info):
                raise ValueError(f"Refusing a linked plugin path: {child}")
            if stat.S_ISDIR(info.st_mode):
                yield from scan(child)
            elif not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise ValueError(f"Expected a regular, unlinked plugin file: {child}")
            yield child

    try:
        actual = set(scan(path))
        files = spec.read(path)
        expected = set()
        for relative in files:
            file = path / relative
            expected.add(file)
            expected.update(path / parent for parent in Path(relative).parents if parent != Path("."))
        if actual != expected or _record(files) != record:
            raise ValueError("Contents differ from capillary.lock.")
    except (ValueError, RecursionError) as error:
        raise ValueError(f"Modified plugin {record['name']} at {path}. Save local edits before restoring. {error}") from error


def _present(project, records, allow_missing=False):
    present = set()
    for name, item in records.items():
        path = _path(project, name)
        if path.exists():
            _verify(path, item)
            present.add(name)
        elif not allow_missing:
            raise ValueError(f"Missing {name}. Run capillary install --locked --trust after reviewing capillary.lock.")
    return present


def _compatible(item, system=None):
    return (system or cli.SYSTEM) in item["platforms"] and spec.matches(cli.VERSION, item["sdk"])


def _verified(project, config):
    validate(config)
    roots, records, _ = _read_lock(project)
    if roots != config.get("plugins", {}):
        raise ValueError("Missing or stale capillary.lock. Review capillary.json and run capillary install --trust.")
    _present(project, records)
    for name, item in records.items():
        if not _compatible(item):
            raise ValueError(f"{name} is incompatible with {cli.SYSTEM} or Capillary {cli.VERSION}.")
    return roots, records


def installed(project, config):
    """Read only the lock and the verified local trees, dependencies first."""
    project = project.resolve()
    roots, records = _verified(project, config)
    return [({k: v for k, v in records[name].items() if k != "sha256"}, _path(project, name))
            for name in _order(roots, records)]


def _resolve(roots, old, catalog, refresh, system=None):
    """Backtrack when another root constrains an already selected dependency."""
    choices = {}
    retired = set()
    for item in catalog["plugins"]:
        previous = old.get(item["name"])
        if previous and previous["version"] == item["version"] and previous["sha256"] != item["sha256"]:
            raise ValueError(f"Registry SHA-256 changed for {item['name']}@{item['version']}. Check the registry.")
        if item.get("retired"):
            retired.add((item["name"], item["version"]))
        elif _compatible(item, system):
            choices.setdefault(item["name"], {})[item["version"]] = item
    for name, record in old.items():
        if _compatible(record, system) and (name, record["version"]) not in retired:
            choices.setdefault(name, {})[record["version"]] = record

    attempts = 0
    selected = {}

    def solve():
        nonlocal attempts
        attempts += 1
        if attempts > 10000:
            raise ValueError("Too many plugin combinations. Pin more exact versions.")
        needed = {name: [requirement] if requirement else [] for name, requirement in roots.items()}
        for item in selected.values():
            for name, requirement in item["dependencies"].items():
                needed.setdefault(name, []).append(requirement)
        for name, item in selected.items():
            if not all(spec.matches(item["version"], req) for req in needed[name]):
                return f"{name} requires {' and '.join(needed[name])}"
        pending = needed.keys() - selected.keys()
        if not pending:
            try:
                _order(roots, selected)
            except ValueError as error:
                return str(error)
            return None

        name = min(pending, key=lambda key: (key not in refresh, key not in roots, key))
        candidates = sorted(choices.get(name, {}).values(), key=lambda item: spec.version(item["version"]), reverse=True)
        if name not in refresh and name in old:
            candidates.sort(key=lambda item: item["version"] != old[name]["version"])
        reason = f"{name} requires {' and '.join(needed[name]) or 'a compatible release'}"
        for item in candidates:
            if all(spec.matches(item["version"], req) for req in needed[name]):
                selected[name] = item
                reason = solve()
                if reason is None:
                    return None
                del selected[name]
        return reason

    try:
        conflict = solve()
    except RecursionError:
        raise ValueError("Plugin dependency graph too deep.") from None
    if conflict:
        raise ValueError(f"Cannot resolve plugins for {system or cli.SYSTEM} with SDK {cli.VERSION}: {conflict}.")
    fields = spec.REQUIRED | spec.OPTIONAL | {"sha256"}
    return {key: {k: v for k, v in item.items() if k in fields} for key, item in selected.items()}


def _json_bytes(data, sort_keys=False):
    return (json.dumps(data, indent=2, ensure_ascii=False, sort_keys=sort_keys) + "\n").encode("utf-8")


def _commit(project, sources, removed, changes, check):
    """Stage all bytes first and undo completed swaps if a later operation fails."""
    with tempfile.TemporaryDirectory(dir=project) as directory:
        stage = Path(directory)
        moves = []
        for name in sorted(sources.keys() | removed):
            dest = _path(project, name)
            new = None
            if name in sources:
                new = stage / str(len(moves))
                new.mkdir()
                for relative, text in sources[name].items():
                    file = cli.local(new, relative)
                    file.parent.mkdir(parents=True, exist_ok=True)
                    with file.open("xb") as stream:
                        stream.write(text.encode("utf-8"))
                _verify(new, _record(sources[name]))
            moves.append((dest, new))
        for path, data in changes.items():
            new = stage / path.name
            new.write_bytes(data)
            if path.exists():
                shutil.copymode(path, new)
            moves.append((path, new))

        check()
        backups = []
        created = []
        try:
            for dest, new in moves:
                for parent in reversed(dest.relative_to(project).parents):
                    folder = project / parent
                    if not folder.exists():
                        folder.mkdir()
                        created.append(folder)
                backup = None
                if dest.exists():
                    backup = stage / f"old-{len(backups)}"
                    if dest.is_dir():
                        dest.rename(backup)
                    else:
                        shutil.copy2(dest, backup)
                backups.append((dest, backup, new))
                if new:
                    new.replace(dest)
        except BaseException:
            for dest, backup, new in reversed(backups):
                if new and not new.exists():
                    dest.rename(new)
                if backup and not dest.exists():
                    backup.rename(dest)
            for folder in reversed(created):
                folder.rmdir()
            raise


def _review(old, records, present, catalog):
    sources = {}
    lookup = {(item["name"], item["version"]): item for item in catalog["plugins"]}
    for name in sorted(old.keys() - records.keys()):
        print(f"Remove {name}@{old[name]['version']} · permissions {_permissions(old[name])}")
    for name, item in sorted(records.items()):
        previous = old.get(name)
        if name in present and item == previous:
            continue
        version = item["version"]
        entry = lookup.get((name, version))
        if not entry:
            raise ValueError(f"Cannot restore {name}@{version} from this registry. Check --registry.")
        if entry.get("retired"):
            raise ValueError(f"Retired plugin {name}@{version}. {entry['retired']}")
        if (("files" in entry and _record(entry["files"]) != item) or entry["sha256"] != item["sha256"]
                or (previous and previous["version"] == version and item != previous)):
            raise ValueError(f"SHA-256 or metadata mismatch for {name}@{version} against capillary.lock.")
        sources[name] = entry.get("files")
        before = previous["version"] + " → " if previous and previous != item else ""
        verb = "Update" if before else "Restore" if previous else "Install"
        print(f"{verb} {name} {before}{version} ({_publisher(entry)}, {entry['size']} bytes)")
        print(f"  {item['repository']} · {item['license']} · SHA-256 {item['sha256']}")
        print(f"  Code: {', '.join(k for k in ('renderer', 'blood', 'native') if k in item)}")
        print(f"  Permissions: {_permissions(item)}")
        if previous:
            for sign, a, b in (("+", item, previous), ("-", previous, item)):
                for permission in sorted(set(a["permissions"]) - set(b["permissions"])):
                    print(f"    {sign} {permission}")
        for warning in catalog.get("advisories", []):
            if warning["name"] == name and spec.matches(version, warning["version"]):
                print(f"  Advisory: {warning['message']}")
    return sources


def _approve(args):
    if args.trust:
        return
    if sys.stdin.isatty():
        try:
            if input("Trust all selected plugin source and dependencies? [y/N] ").strip().lower() in ("y", "yes"):
                return
        except EOFError:
            pass
    raise ValueError("Review all plugin source and permissions first. Pass --trust to accept these changes.")


def _target(args):
    target = args.target
    if target and not target.startswith("@"):
        if args.project:
            raise ValueError("Specify an optional @scope/name followed by the project directory.")
        args.project = Path(target)
        return None
    return target


def install(args):
    """Restore project plugins or add a scoped plugin."""
    name = _target(args)
    if args.locked and name:
        raise ValueError("Use --locked to restore the entire project without changing requirements.")
    _change(args, "add" if name else "install", name)


def update(args):
    """Upgrade one or all plugins within the project's version requirements."""
    _change(args, "update", _target(args))


def change(args):
    """Handle scoped add and remove from the existing plugin commands."""
    _change(args, args.command, args.name)


def _change(args, action, target):
    project = (args.project or Path.cwd()).resolve()
    if target is not None:
        name, sep, constraint = target[1:].partition("@")
        target = spec.name("@" + name)
        if sep:
            if action != "add":
                raise ValueError("Use add @scope/name@VERSION to change a version requirement.")
            spec.requirement(constraint)
    with cli.locked(project):
        manifest = cli.local(project, "capillary.json")
        config = cli.config_for(project)
        original = manifest.read_bytes()
        if spec.parse(original.decode("utf-8")) != config:
            raise ValueError("capillary.json changed during install.")
        locked_roots, old, raw = _read_lock(project)
        roots = _requirements(config.get("plugins", {})).copy()
        if (action in ("remove", "update") or getattr(args, "locked", False)) and (
                locked_roots != roots or (raw is None and getattr(args, "locked", False))):
            raise ValueError("Missing or stale capillary.lock. Review capillary.json and run capillary install --trust.")
        present = _present(project, old, allow_missing=True)
        catalog = {"plugins": []}
        if action == "remove":
            if target not in roots:
                raise ValueError(f"{target} is not a direct dependency.")
            del roots[target]
            records = {key: old[key] for key in _order(roots, old)}
        else:
            if action == "add":
                roots[target] = constraint or roots.get(target)
            if action == "update" and target and target not in old:
                raise ValueError(f"{target} is not installed.")
            if action == "install" and roots == locked_roots:
                records = old
                if records.keys() - present:
                    catalog = _catalog(args)
            else:
                catalog = _catalog(args)
                refresh = ({target} if target else set(old)) if action == "update" else set()
                records = _resolve(roots, old, catalog, refresh)
                if action == "add" and not roots[target]:
                    roots[target] = "^" + records[target]["version"]
            for name, item in records.items():
                if not _compatible(item):
                    raise ValueError(f"{name} is incompatible with {cli.SYSTEM} or Capillary {cli.VERSION}.")
        if len(_order(roots, records)) != len(records):
            raise ValueError("Unexpected plugins in resolved graph.")
        updated = dict(config)
        if roots != config.get("plugins", {}):
            if roots:
                updated["plugins"] = dict(sorted(roots.items()))
            else:
                updated.pop("plugins", None)
            cli.validate(updated)
        changes = {}
        if locked_roots != roots or old != records:
            lock = {"schema": 1, "roots": roots, "plugins": records}
            data = _json_bytes(lock, sort_keys=True)
            if len(data) > MAX_LOCK_BYTES:
                raise ValueError("Resolved capillary.lock exceeds 4 MiB.")
            changes[project / "capillary.lock"] = data
        if updated != config:
            changes[manifest] = _json_bytes(updated)
        sources = _review(old, records, present, catalog) if action != "remove" else {}
        removed = present - records.keys()
        if action == "remove":
            print(f"Remove direct requirement {target}.")
            for name in sorted(old.keys() - records.keys()):
                print(f"Remove {name}@{old[name]['version']}")
        if roots != locked_roots and action != "remove":
            for name, requirement in sorted(roots.items()):
                print(f"Require {name}@{requirement}")
        if not (sources or removed or changes):
            print("Plugins are up to date.")
            return

        def check_destinations():
            for name in sources.keys() - present:
                if _path(project, name).exists():
                    raise ValueError(f"Refusing to overwrite existing files for {name}.")

        check_destinations()
        print("No app services or window permissions will change.")
        if args.dry_run:
            return
        if action != "remove":
            if getattr(args, "review", None):
                args.review(project, config, roots, old, records, present, catalog)
            else:
                _approve(args)
            # Only fetch live sources for an approved plan. Revalidate before writing any files.
            for name, files in sources.items():
                if files is None:
                    import plugin_live
                    sources[name] = plugin_live.fetch(records[name])

        def check():
            # Recheck after registry I/O, interactive review and staging.
            if (cli.local(project, "capillary.json").read_bytes() != original or _read_lock(project)[2] != raw
                    or _present(project, old, allow_missing=True) != present):
                raise ValueError("Project changed during review. Retry the operation.")
            check_destinations()

        _commit(project, sources, removed, changes, check)
    print(f"Saved {len(records)} locked plugin(s).")


def outdated(args):
    """Report available releases and the result of a compatible update."""
    project = (args.project or Path.cwd()).resolve()
    with cli.locked(project):
        roots, old = _verified(project, cli.config_for(project))
    catalog = _catalog(args)
    proposed = _resolve(roots, old, catalog, set(old))
    results = []
    for name, item in sorted(old.items()):
        versions = [e["version"] for e in catalog["plugins"] if e["name"] == name and not e.get("retired")]
        current = item["version"]
        latest = max(versions + [current], key=spec.version)
        wanted = proposed.get(name, {}).get("version")
        if current != latest or current != wanted:
            results.append({"name": name, "current": current, "wanted": wanted, "latest": latest})
    if args.json:
        print(json.dumps(results, indent=2))
        return
    for row in results:
        print(f"{row['name']}  current {row['current']}  compatible {row['wanted'] or 'removed'}  latest {row['latest']}")
    if not results:
        print("Plugins are up to date.")


def _check_inventory(project, records):
    root = cli.local(project, "capillary_plugins")
    if not root.exists():
        return
    for scope in root.iterdir():
        if cli.linked(scope) or not scope.is_dir():
            raise ValueError(f"Unexpected path in plugin directory: {scope}")
        for plugin in scope.iterdir():
            if f"@{scope.name}/{plugin.name}" not in records:
                raise ValueError(f"Untracked plugin path: {plugin}")


def audit(args):
    """Check installed sources against the lock, catalog hashes and advisories."""
    project = (args.project or Path.cwd()).resolve()
    issues = []
    results = []
    try:
        with cli.locked(project):
            _, old = _verified(project, cli.config_for(project))
            if args.strict:
                _check_inventory(project, old)
        catalog = _catalog(args)
        lookup = {(item["name"], item["version"]): item for item in catalog["plugins"]}
        for name, item in sorted(old.items()):
            version = item["version"]
            entry = lookup.get((name, version))
            if not entry:
                issues.append(f"{name}@{version} is missing from the registry.")
            elif entry["sha256"] != old[name]["sha256"]:
                issues.append(f"{name}@{version} SHA-256 differs from the registry.")
            elif entry.get("retired"):
                issues.append(f"{name}@{version} retired. {entry['retired']}")
            elif args.strict and not entry["verified"]:
                issues.append(f"{name}@{version} has an unverified publisher.")
            for warning in catalog.get("advisories", []):
                if warning["name"] == name and spec.matches(version, warning["version"]):
                    issues.append(f"{name}@{version}: {warning['message']}")
            results.append({"name": name, "version": version, "permissions": item["permissions"],
                            "verified": bool(entry and entry["verified"] and entry["sha256"] == item["sha256"]),
                            "sha256": item["sha256"]})
    except (cli.Problem, OSError, ValueError) as error:
        issues.append(str(error))
    if args.json:
        print(json.dumps({"plugins": results, "issues": issues}, indent=2))
    else:
        for item in results:
            print(f"{item['name']}@{item['version']} ({_publisher(item)}) · permissions {_permissions(item)}")
        for issue in issues:
            print(f"  {issue}")
        print(f"Audited {len(results)} plugin(s), {len(issues)} issue(s).")
    return int(bool(issues))
