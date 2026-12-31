"""Manage scoped plugins, built-in capabilities and trusted project-local Blood packages."""
from copy import deepcopy
import json
from pathlib import Path
import shutil
import tempfile


# The manifest is the source of truth, including for hand-edited projects.
# Public name -> manifest section, setting, required window permission.
BUILTINS = {
    "sqlite": ("services", "sqlite", ".SQLite"),
    "secure": ("services", "secure", ".Secure"),
    "fs": ("services", "fs", ".FileSystem"),
    "http": ("services", "http", ".HTTP"),
    "process": ("services", "process", ".Process"),
    "tray": ("desktop", "tray", None),
    "notifications": ("desktop", "notifications", ".Notifications"),
    "single-instance": ("desktop", "singleInstance", None),
}


# Only these built-in settings may be activated by a registry plugin.
INTEGRATIONS = {
    "sqlite": ("sqlite",),
    "auth": ("secure", "http"),
    "notifications": ("notifications",),
    "tray": ("tray",),
    "files": ("fs",),
}


def commands(commands):
    import plugin_install

    for command, help_text in (
        ("add", "add a scoped plugin, built-in capability or local Blood package"),
        ("remove", "disable a plugin or unregister a local Blood package"),
    ):
        parser = commands.add_parser(command, help=help_text)
        parser.add_argument("name", help=", ".join(BUILTINS) + ", @scope/name, or a project-relative path such as lib/reading")
        parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
        if command == "remove":
            parser.add_argument("--dry-run", action="store_true", help="preview scoped plugin removal")
        if command == "add":
            plugin_install.install_options(parser)
            parser.add_argument("--version", help="scoped plugin version or range, e.g. ^1.0.0")
            options = parser.add_mutually_exclusive_group()
            options.add_argument("--menu", action="append", help="declared tray menu ID (repeatable)")
            options.add_argument("--host", action="append", help="allowed HTTP hostname (repeatable)")
            options.add_argument("--executable", action="append", help="bundled process name (repeatable)")
        parser.set_defaults(plugin_action=change)
    parser = commands.add_parser("plugins", help="list available plugins and project settings")
    parser.add_argument("project", type=Path, nargs="?")
    parser.add_argument("--json", action="store_true", help="print settings and required permissions as JSON")
    parser.set_defaults(plugin_action=show)


def show(args):
    import cli

    project = (args.project or Path.cwd()).resolve()
    config = cli.config_for(project) if args.project or (project / "capillary.json").exists() else {}
    plugins = {}
    for name, (section, key, permission) in BUILTINS.items():
        value = config.get(section, {}).get(key)
        plugins[name] = {"enabled": bool(value), "permission": permission, "value": value}
    packages = config.get("packages", [])
    scoped = config.get("plugins", {})
    if args.json:
        print(json.dumps({"plugins": plugins, "packages": packages, "scoped": scoped}, indent=2, ensure_ascii=False))
        return
    print("Built-in plugins" + (f" for {config['name']}" if config else ""))
    for name, item in plugins.items():
        state = "enabled" if item["enabled"] else "disabled"
        detail = ", ".join(item["value"]) if isinstance(item["value"], list) else ""
        if name == "tray" and item["value"]:
            detail = ", ".join(item["value"]["items"])
        grant = item["permission"] or "app-wide"
        print(f"  {name:17} {state if config else '':9} {grant:16} {detail}".rstrip())
    if packages:
        print("Local Blood packages")
        for path in packages:
            print(f"  {path}")
    if scoped:
        print("Scoped plugin requirements")
        for name, requirement in sorted(scoped.items()):
            print(f"  {name}@{requirement}")
    print("Browse scoped plugins with capillary search or legacy plugins with capillary registry list --kind plugin.")
    if config:
        print("Run capillary inspect to review actual window permissions.")


def builtin(config, name, adding, hosts=None, executables=None, menus=None):
    import cli

    section, key, permission = BUILTINS[name]
    settings = config.setdefault(section, {})
    if adding:
        if name == "http" and not hosts:
            raise cli.Problem("Specify an allowed hostname with --host api.example.com.")
        if name == "process" and not executables:
            raise cli.Problem("Specify a bundled executable name with --executable NAME.")
        if name == "tray":
            if not menus:
                raise cli.Problem("Specify a declared Blood menu ID with --menu ID.")
            tray = settings.setdefault(key, {"title": config["name"], "items": []})
            for item in menus:
                if item not in tray["items"]:
                    tray["items"].append(item)
            return ("Tray actions must match capillary.MenuItem IDs in src/main.blood. "
                    "Handle .Menu in Blood. No window permissions changed.")
        if hosts or executables:
            values = settings.setdefault(key, [])
            for value in hosts or executables:
                value = value.lower() if hosts else value
                if value not in values:
                    values.append(value)
        else:
            settings[key] = True
    else:
        settings.pop(key, None)
        if not settings:
            config.pop(section)
    if permission:
        if adding:
            return (f"Add {permission} to permissions in each trusted capillary.Window in src/main.blood "
                    f"(for example, permissions: [{permission}]). No window permissions changed.")
        return f"Remove unused {permission} grants and calls from your app. Stored data is untouched."
    return "This setting applies to the whole app."


def package(config, project, name, adding):
    import cli

    path = name[2:] if name.startswith("./") else name
    if not cli.relative_path(path) or ("/" not in name and path not in config.get("packages", [])):
        raise cli.Problem("Use a built-in from capillary plugins or a project-relative path such as ./reading.")
    packages = config.setdefault("packages", [])
    if adding:
        manifest = cli.local(project, path + "/package.blood")
        if not manifest.is_file():
            raise cli.Problem(f"Missing local Blood package manifest: {manifest}")
        frontend = config.get("frontend", "web").casefold().split("/")
        parts = path.casefold().split("/")
        if parts[:len(frontend)] == frontend or frontend[:len(parts)] == parts:
            raise cli.Problem("Keep Blood packages separate from the frontend directory.")
        if path not in packages:
            packages.append(path)
        return ('Use only trusted code. Add Dep { name: "PACKAGE_NAME" } to src/package.blood '
                'using the name from ' + path + '/package.blood, then run capillary check.')
    if path in packages:
        packages.remove(path)
    if not packages:
        config.pop("packages")
    return "Remove unused dependencies from src/package.blood. Package files are untouched."


def change(args):
    import cli

    project = args.project.resolve()
    adding = args.command == "add"
    hosts = getattr(args, "host", None)
    executables = getattr(args, "executable", None)
    menus = getattr(args, "menu", None)
    if menus and args.name != "tray":
        raise cli.Problem("Use --menu only with tray.")
    if (hosts and args.name != "http") or (executables and args.name != "process"):
        raise cli.Problem("Use --host only with http and --executable only with process.")
    version = getattr(args, "version", None)
    if args.name.startswith("@"):
        import plugin_install

        if version is not None:
            if "@" in args.name[1:]:
                raise cli.Problem("Specify a version either in the plugin name or with --version.")
            args.name += "@" + version
        return plugin_install.change(args)
    if any(getattr(args, key, None) for key in ("version", "registry", "sha256", "trust", "dry_run")):
        raise cli.Problem("Use scoped plugin options only with @scope/name.")
    with cli.locked(project):
        config = cli.config_for(project)
        before = deepcopy(config)
        if args.name in BUILTINS:
            hint = builtin(config, args.name, adding, hosts, executables, menus)
        else:
            hint = package(config, project, args.name, adding)
        cli.validate(config)
        if config != before:
            manifest = project / "capillary.json"
            with tempfile.TemporaryDirectory(dir=project) as tmp:
                updated = Path(tmp) / manifest.name
                updated.write_text(json.dumps(config, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
                shutil.copymode(manifest, updated)
                updated.replace(manifest)
    print(f"{'Enabled' if adding else 'Disabled'} {args.name} for {config['name']}.\n{hint}")
