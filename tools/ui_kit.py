"""Install selected local UI sources without modifying app entry points."""
from pathlib import Path
import json

import scaffolds

BASICS = ("button", "input", "textarea", "select", "label", "checkbox", "switch",
          "radio-group", "slider", "table", "list", "badge")
FIELDS = ("input", "textarea", "select")
GROUPS = {
    "Basics": BASICS,
    "Layout": ("card", "accordion", "collapsible", "separator", "panel", "scroll-area",
               "resizable-panels", "icon"),
    "Forms": ("form", "fieldset", "input-group", "combobox", "color-picker", "date-picker",
              "date-range-picker", "time-picker", "number-input", "currency-input", "range-slider",
              "password-input", "otp-input", "multi-select", "tags-input", "autocomplete",
              "input-mask", "tree-select", "file-picker", "dropzone"),
    "Overlays": ("dialog", "alert-dialog", "drawer", "sheet", "popover", "tooltip", "dropdown-menu"),
    "Navigation": ("tabs", "sidebar", "menubar", "navigation-menu", "breadcrumb", "stepper", "pagination"),
    "Commands": ("command-palette", "toolbar", "context-menu", "command-bar", "button-group",
                 "toggle-group", "split-button", "kbd", "shortcut-recorder"),
    "Feedback": ("notifications", "task-list", "avatar", "alert", "skeleton", "spinner",
                 "progress-bar", "empty-state", "timeline", "notification-centre"),
    "Data": ("data-grid", "chart", "code-editor", "property-inspector", "virtual-list",
             "tree-view", "tree-table", "log-viewer", "json-viewer", "diff-viewer"),
    "Desktop": ("file-explorer", "window-chrome", "status-bar", "dockable-panels", "settings-window",
                "download-manager", "file-browser", "path-bar", "native-menu", "system-tray", "terminal"),
}
COMPONENTS = tuple(name for names in GROUPS.values() for name in names)
COLLECTIONS = {group.lower(): names for group, names in GROUPS.items()}
CHOICES = ", ".join((*COLLECTIONS, "theme", "icon/NAME", *COMPONENTS))


def icons():
    folder = Path(__file__).resolve().parents[1] / "ui/icons"
    return {f"icon/{path.stem}": f"icons/{path.name}" for path in sorted(folder.glob("*.svg"))}


def list_components(args):
    if args.json:
        print(json.dumps(GROUPS, indent=2))
        return
    for group, names in GROUPS.items():
        print(f"{group:<18} {'  '.join(names)}")
    print("\nInstall components with capillary ui add tabs toolbar or a collection with capillary ui add forms.")
    print("Collections: " + ", ".join(COLLECTIONS))
    print("Extras: theme, icon/NAME. Use --unstyled to omit stylesheets.")
    print("Icons: " + ", ".join(key[5:] for key in icons()))


def arguments(parser, action):
    if action not in ("add", "list"):
        parser.add_argument("project", type=Path, nargs="?", default=Path.cwd(),
                            help="copy the core kit into PROJECT (default: current directory)")
        parser.epilog = "Browse components with capillary ui list. Install with capillary ui add COMPONENT [--project PATH]."
        return
    commands = parser.add_subparsers()
    if action == "list":
        listing = commands.add_parser("list", help="show available components by group")
        listing.add_argument("--json", action="store_true", help="print grouped component names as JSON")
        listing.set_defaults(ui_action=list_components)
        return
    parser = commands.add_parser("add", help="install individual components and their core files")
    parser.set_defaults(ui_action=add)
    parser.add_argument("components", nargs="*", metavar="COMPONENT",
                        help="one or more of " + CHOICES)
    parser.add_argument("--unstyled", action="store_true", help="copy scripts and declarations without stylesheets")
    parser.add_argument("--project", type=Path, help="app directory for ui add (default: current directory)")
    parser.add_argument("--framework", choices=scaffolds.VITE, type=str.lower,
                        help="select the lifecycle adapter (auto-detected in Capillary Vite projects)")


def destination(project, config, framework):
    import cli

    # Bundling the sources keeps them out of the directory Vite clears at build time.
    if (project / "vite.config.js").is_file() and (project / "ui/index.html").is_file():
        root = cli.local(project, "ui")
        manifest = cli.local(project, "package.json")
        if not framework and manifest.is_file():
            package = json.loads(manifest.read_text(encoding="utf-8"))
            if not isinstance(package, dict) or not isinstance(package.get("dependencies", {}), dict):
                raise cli.Problem("Expected a package.json object with a dependencies map.")
            deps = package.get("dependencies", {})
            framework = next((name for name in scaffolds.VITE if
                              ("solid-js" if name == "solid" else name) in deps), None)
    else:
        root = cli.local(project, config.get("frontend", "web"))
    if not root.is_dir():
        raise cli.Problem(f"Expected an existing frontend at {root}.")
    return cli.local(root, "capillary-ui"), framework or "vanilla"


def add(args):
    import cli

    catalog = icons()
    if not args.components or any(arg not in (*COLLECTIONS, *COMPONENTS, "theme") and arg not in catalog
                                  for arg in args.components):
        raise cli.Problem("Use capillary ui add with one or more of " + CHOICES)
    project = (args.project or Path.cwd()).resolve()
    requested = list(dict.fromkeys(
        name for arg in args.components for name in COLLECTIONS.get(arg, (arg,))
    ))
    components = list(dict.fromkeys("icon" if name in catalog else name for name in requested if name != "theme"))
    shared = ["ui", "field"] if any(name in FIELDS for name in components) else ["ui"]
    extensions = (".js", ".d.ts") if args.unstyled else (".css", ".js", ".d.ts")
    with cli.locked(project):
        dest, framework = destination(project, cli.config_for(project), args.framework)
        names = [name + ext for name in shared + components for ext in extensions]
        if "theme" in requested:
            names.extend(["design.js", "design.d.ts"])
        names.extend(path for key, path in catalog.items() if "icon" in requested or key in requested)
        if framework != "vanilla":
            names.extend([framework + ".js", framework + ".d.ts"])
        pending = {}
        for name in names:
            path = cli.local(dest, name)
            source = (cli.ROOT / "ui" / name).read_bytes()
            if not path.exists():
                pending[path] = source
            elif not path.is_file() or path.read_bytes() != source:
                raise cli.Problem(f"Local file differs from the SDK: {path}. Move it aside or merge it first.")

        dest.mkdir(exist_ok=True)
        if any(path.parent != dest for path in pending):
            cli.local(dest, "icons").mkdir(exist_ok=True)
        created = []
        try:
            for path, data in pending.items():
                with path.open("xb") as file:
                    created.append(path)
                    file.write(data)
        except OSError:
            for path in created:
                path.unlink(missing_ok=True)
            raise

    print(f"Ready in {dest} ({framework}): " + ", ".join(requested))
    load = [*shared, *(["design"] if "theme" in requested else []), *components]
    print("Script order: " + ", ".join(name + ".js" for name in load))
    if not args.unstyled:
        print("Stylesheet order: " + ", ".join(name + ".css" for name in shared + components))
    print("Call CapillaryUI.theme() or use CapillaryTheme.apply() with design.js.")
    if framework != "vanilla":
        print(f"Import the {framework} adapter from ./capillary-ui/{framework}.js.")
