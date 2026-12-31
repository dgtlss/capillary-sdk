"""Project choices, main-window grants and offline Vite starters."""
import json
from pathlib import Path
import re
import shutil
import sys

import plugins

VITE = ("vanilla", "react", "vue", "svelte", "solid")
FRAMEWORKS = ("html", *VITE)
STARTERS = ("counter", "tally")
PERMISSIONS = ("Window", "ClipboardRead", "ClipboardWrite", "OpenText", "ImportFile",
               "SaveText", "Message", "Storage", "UserPresence")
PLUGIN_GRANTS = {grant[1:]: name for name, (_, _, grant) in plugins.BUILTINS.items() if grant}


def arguments(new, templates):
    new.add_argument("project", type=Path, nargs="?")
    new.add_argument("-i", "--interactive", action="store_true", help="prompt for missing project settings")
    new.add_argument("--name")
    new.add_argument("--id")
    new.add_argument("--framework", choices=FRAMEWORKS, type=str.lower,
                     help="frontend for counter or tally (html needs no build)")
    new.add_argument("--template", choices=tuple(templates), type=str.lower,
                     help="app starter (framework names are shortcuts for tally)")
    new.add_argument("--capability", "--capabilities", dest="capabilities", action="append", metavar="LIST",
                     help="additional plugins, repeat or separate with commas: " + ", ".join(plugins.BUILTINS))
    new.add_argument("--menu", action="append", help="declared tray menu action (repeatable)")
    new.add_argument("--host", action="append", help="allowed HTTP host (repeatable)")
    new.add_argument("--executable", action="append", help="allowed bundled process name (repeatable)")
    new.add_argument("--permission", "--permissions", dest="permissions", action="append", metavar="LIST",
                     help="additional main window grants, repeat or separate with commas: "
                     + ", ".join((*PERMISSIONS, *PLUGIN_GRANTS)))


def ask(prompt, default=""):
    import cli

    try:
        suffix = f" [{default or 'automatic'}]" if default is not None else ""
        return input(f"{prompt}{suffix}: ").strip() or default
    except EOFError:
        raise cli.Problem("Input ended before the project was created.") from None


def select(label, choices, values=None, *, multiple=False, required=False):
    """Use the same allowlist for flags and interactive answers."""
    import cli

    def key(name):
        return name.removeprefix(".").lower().replace("-", "").replace("_", "")

    names = {key(item): item for item in choices}
    if values is None:
        print(label)
        for number, item in enumerate(choices, 1):
            print(f"  {number}. {item}")
            names[str(number)] = item
    while True:
        answer = ",".join(values) if values is not None else ask(
            "Names or numbers, separated by commas" if multiple else "Name or number",
            "none" if multiple and not required else choices[0])
        if multiple and not required and answer.lower() == "none":
            return []
        items = [names.get(key(part.strip())) for part in answer.split(",")]
        if all(items) and (multiple or len(items) == 1):
            return list(dict.fromkeys(items)) if multiple else items[0]
        message = f"Choose {label.lower()} from " + ", ".join(choices) + "."
        if values is not None:
            raise cli.Problem(message)
        print(message)


def prepare(args, templates):
    import cli

    if args.project is None:
        if not args.interactive and not sys.stdin.isatty():
            raise cli.Problem(f"Specify a project directory or use capillary {args.command} --interactive.")
        args.interactive = True
        args.project = Path(ask("Project directory", "MyApp")).expanduser()
    if args.template in VITE:
        if args.framework and args.framework != args.template:
            raise cli.Problem("Framework and template disagree. Use --template counter or --template tally.")
        args.framework, args.template = args.template, "tally"
    if args.template is None:
        choices = list(STARTERS)
        if args.framework not in VITE:
            choices.extend(t for t in templates if t not in (*VITE, *STARTERS) and not (args.framework and t == "plain"))
        args.template = select("Template", choices) if args.interactive else "counter"
    if args.template in STARTERS:
        if args.framework is None:
            args.framework = select("Framework", FRAMEWORKS) if args.interactive else "html"
    elif args.framework in VITE or (args.template == "plain" and args.framework):
        raise cli.Problem(f"{args.template} has a fixed UI. Use --template counter or --template tally for a framework.")
    if not args.interactive:
        return
    config = cli.config_for(templates[args.template])
    for key, label, default in (("name", "App name", args.project.name), ("id", "Reverse DNS app ID", "")):
        if getattr(args, key) is not None:
            continue
        while True:
            value = ask(label, default)
            try:
                if value:
                    cli.validate({**config, key: value})
                setattr(args, key, value or None)
                break
            except cli.Problem as error:
                print(error)


def configure(args, config, template):
    """Apply host settings separately from the renderer's authority."""
    import cli

    if config.get("renderer") == "native":
        if args.capabilities or args.permissions or args.host or args.executable or args.menu:
            raise cli.Problem("The native starter has no webview plugins or window grants.")
        return
    source = (template / "src/main.blood").read_text(encoding="utf-8")
    menus = re.findall(r'capillary\.MenuItem\s*\{\s*id: "([^"]+)"', source)
    options = [name for name in plugins.BUILTINS if name != "tray" or menus]
    if args.interactive:
        enabled = [name for name, (section, field, _) in plugins.BUILTINS.items() if config.get(section, {}).get(field)]
        grants = re.search(r"permissions: \[([^\]]*)\]", source)
        print("Template capabilities:", ", ".join(enabled) or "none")
        print("Template main window permissions:", grants[1] if grants else "none")
    capabilities = []
    if args.interactive or args.capabilities:
        capabilities = select("Additional capabilities", options, args.capabilities, multiple=True)
    for name, flag, label in (("http", "host", "Allowed HTTP hosts"),
                              ("process", "executable", "Bundled executable names"),
                              ("tray", "menu", "Tray menu actions")):
        if getattr(args, flag) and name not in capabilities:
            raise cli.Problem(f"Use --{flag} with --capability {name}.")
        if name not in capabilities or getattr(args, flag):
            continue
        if name == "tray":
            if args.interactive:
                args.menu = select(label, menus, multiple=True, required=True)
            elif len(menus) == 1:
                args.menu = menus
        elif args.interactive:
            while True:
                answer = ask(label + " (comma-separated)", None)
                if not answer:
                    print(f"Specify at least one value for {name}.")
                    continue
                values = [value.strip() for value in answer.split(",")]
                if name == "http":
                    values = [host.lower() for host in values]
                try:
                    cli.validate({**config, "services": {name: values}})
                except (ValueError, cli.Problem) as error:
                    print(error)
                    continue
                setattr(args, flag, values)
                break
    if args.menu and not set(args.menu).issubset(menus):
        raise cli.Problem("Choose a declared tray menu action from " + ", ".join(menus) + ".")
    for name in capabilities:
        plugins.builtin(config, name, True, hosts=args.host if name == "http" else None,
                        executables=args.executable if name == "process" else None,
                        menus=args.menu if name == "tray" else None)
    cli.validate(config)
    if args.interactive or args.permissions:
        available = list(PERMISSIONS)
        for grant, name in PLUGIN_GRANTS.items():
            section, setting, _ = plugins.BUILTINS[name]
            if config.get(section, {}).get(setting):
                available.append(grant)
        try:
            args.permissions = select("Additional main window permissions", available, args.permissions, multiple=True)
        except cli.Problem as error:
            if not args.permissions:
                raise
            raise cli.Problem(f"{error} Service grants require the matching --capability.") from None


def grant(folder, template, permissions):
    """Edit only the first (main) window of the bundled web starters."""
    import cli

    path = folder / "src/main.blood"
    source = path.read_text(encoding="utf-8")
    before, window, rest = source.partition("capillary.Window {")
    main, separator, others = rest.partition("capillary.Window {")
    indent = re.match(r"\s+(?=title:)", main)
    if not window or not indent:
        raise cli.Problem("Expected the starter's main window to be declared first.")
    existing = re.search(r"permissions: \[([^\]]*)\]", main)
    grants = existing[1].split(", ") if existing else []
    grants.extend("." + name for name in permissions if "." + name not in grants)
    declaration = "permissions: [" + ", ".join(grants) + "]"
    if existing:
        main = main[:existing.start()] + declaration + main[existing.end():]
    else:
        main = indent[0] + declaration + main
    path.write_text(before + window + main + separator + others, encoding="utf-8")

    # Never invoke an allowed action (especially a modal dialog) as a denial test.
    checks = {
        "counter": {"ClipboardRead": '["cap.clipboard.read"', "Message": '["cap.dialog.confirm"',
                    "Storage": '["cap.store.set"'},
        "ink": {"ClipboardRead": "check(await capillary.clipboard.readText()"},
    }
    skip = tuple(prefix for name, prefix in checks.get(template, {}).items() if name in permissions)
    if skip:
        smoke = folder / "tests/smoke.js"
        lines = smoke.read_text(encoding="utf-8").splitlines(keepends=True)
        smoke.write_text("".join(line for line in lines if not line.lstrip().startswith(skip)), encoding="utf-8")


def frontend(folder, framework, template, name):
    """Combine the selected starter's Blood, preview and tests with its Vite UI."""
    import cli

    source = cli.ROOT / "templates" / framework
    for filename in ("package.json", "package-lock.json"):
        shutil.copyfile(source / filename, folder / filename)
    shutil.copyfile(source.parent / "capillary-vite.js", folder / "capillary-vite.js")
    vite = (source / "vite.config.js").read_text(encoding="utf-8")
    (folder / "vite.config.js").write_text(
        vite.replace("../capillary-vite.js", "./capillary-vite.js"), encoding="utf-8")
    ui = folder / "ui"
    if template == "counter" and framework == "vanilla":
        shutil.copytree(folder / "web", ui)
        index = ui / "index.html"
        html = index.read_text(encoding="utf-8").replace('defer src="main.js"', 'type="module" src="./main.js"')
    else:
        ignore = shutil.ignore_patterns(".DS_Store", "node_modules", ".vite")
        shutil.copytree(source / "ui", ui, ignore=ignore)
        index = ui / "index.html"
        html = index.read_text(encoding="utf-8").replace("<title>Twelve</title>", f"<title>{name}</title>")
        if template == "counter":
            shutil.copyfile(folder / "web/style.css", ui / "style.css")
            shutil.copytree(source.parent / "counter-ui" / framework, ui, dirs_exist_ok=True, ignore=ignore)
            if framework in ("vue", "svelte"):
                (ui / f"Tally.{framework}").unlink()
                entry = ui / "main.js"
                entry.write_text(entry.read_text(encoding="utf-8").replace("Tally", "Counter"), encoding="utf-8")
    index.write_text(html, encoding="utf-8")
    with (folder / ".gitignore").open("a", encoding="utf-8") as ignore:
        ignore.write("node_modules/\n/web/\n")


def development(folder, template, framework, edit):
    """Only create opts into managed builds and known transferable sessions."""
    options = {"live": template in (*STARTERS, "pulse"), "vite": framework in VITE}
    (folder / "capillary.dev.json").write_text(json.dumps(options, indent=2) + "\n", encoding="utf-8")
    if options["vite"]:
        edit = ("Edit `ui/` and `src/main.blood`. Dev installs locked dependencies with "
                "`npm ci --ignore-scripts` and replaces **all of `web/`** on successful Vite builds. "
                "Commit `ui/`, Vite configuration, npm manifests and `capillary.dev.json`. "
                "Before packaging, run dev after your last edit or use `npm run build` with Node.js LTS.")
    if options["live"]:
        edit += (" Compatible Blood edits preserve state on macOS and Linux. "
                 "Use `capillary dev --no-live` for restart-based development.")
    if template != "plain":
        edit += " Open the inspector with Command+Shift+I on macOS or Control+Shift+I elsewhere."
    return edit + " Run `capillary dev --profile` to measure one launch before development."
