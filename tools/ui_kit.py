"""Install selected local UI sources without modifying app entry points."""
from pathlib import Path
import json

import scaffolds

COMPONENTS = ("data-grid", "command-palette", "sidebar", "code-editor", "chart",
              "file-explorer", "window-chrome", "form")


def arguments(parser, adding):
    if not adding:
        parser.add_argument("project", type=Path, nargs="?", default=Path.cwd(),
                            help="copy the core kit into PROJECT (default: current directory)")
        parser.epilog = "Use capillary ui add COMPONENT [--project PATH] to install " + ", ".join(COMPONENTS)
        return
    parser = parser.add_subparsers().add_parser("add", help="install individual components and their core files")
    parser.add_argument("components", nargs="*", metavar="COMPONENT",
                        help="one or more of " + ", ".join(COMPONENTS))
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

    if not args.components or any(name not in COMPONENTS for name in args.components):
        raise cli.Problem("Use capillary ui add with one or more of " + ", ".join(COMPONENTS))
    project = (args.project or Path.cwd()).resolve()
    components = list(dict.fromkeys(args.components))
    with cli.locked(project):
        dest, framework = destination(project, cli.config_for(project), args.framework)
        names = [name + ext for name in ["ui", *components] for ext in (".css", ".js", ".d.ts")]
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

    print(f"Ready in {dest} ({framework}): " + ", ".join(components))
    print("Load ui.css and ui.js first, followed by each component's .css and .js. Call CapillaryUI.theme().")
    if framework != "vanilla":
        print(f"Import the {framework} adapter from ./capillary-ui/{framework}.js.")
