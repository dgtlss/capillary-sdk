"""Collect optional prompts and explain the local frontend build."""
from pathlib import Path

VITE = ("vanilla", "react", "vue", "svelte")


def ask(prompt, default=""):
    import cli

    try:
        return input(f"{prompt} [{default or 'automatic'}]: ").strip() or default
    except EOFError:
        raise cli.Problem("Input ended before the project was created.") from None


def choose(templates):
    choices = list(templates)
    for number, key in enumerate(choices, 1):
        print(f"  {number}. {key}" + (" (Vite)" if key in VITE else ""))
    while True:
        answer = ask("Template name or number", "counter").lower()
        if answer in templates:
            return answer
        if answer in map(str, range(1, len(choices) + 1)):
            return choices[int(answer) - 1]
        print("Choose one of the listed templates.")


def prepare(args, templates):
    import cli

    if not args.interactive:
        if args.project is None:
            raise cli.Problem("Specify a project directory or use capillary new --interactive.")
        args.template = args.template or "counter"
        return
    if args.project is None:
        args.project = Path(ask("Project directory", "MyApp")).expanduser()
    if args.template is None:
        args.template = choose(templates)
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


def finish(args, folder=None):
    if args.template not in VITE:
        return
    project = folder or args.project
    index = project / "ui/index.html"
    source = index.read_text(encoding="utf-8")
    title = args.name or args.project.name
    index.write_text(source.replace("<title>Twelve</title>", f"<title>{title}</title>"), encoding="utf-8")
    with (project / ".gitignore").open("a", encoding="utf-8") as ignore:
        ignore.write("node_modules/\n/web/\n")
    with (project / "README.md").open("a", encoding="utf-8") as readme:
        readme.write(f"""
## {args.template.capitalize()} with Vite

The initial `web/` contains an offline preview in plain JavaScript. Edit
`ui/` for this template. Vite replaces **all** of `web/` on each build.
After reviewing the dependencies, use a current Node.js LTS and npm.

```sh
npm ci --ignore-scripts
npm run build
capillary smoke
```

Commit `ui/`, the Vite config and both npm manifests. After cloning, repeat
the build before launching Capillary. For live edits, run `npm run watch`
alongside `capillary dev`. No Node runtime ships with the application.
""")
    print(f"Offline preview ready. Build {args.template} from ui/ with npm ci --ignore-scripts "
          "and npm run build. Vite replaces web/.")
