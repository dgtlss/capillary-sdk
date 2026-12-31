"""Compile an app-specific local helper. Python is only used by the SDK."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

SOURCE = Path(__file__).resolve().parents[1] / "services"
HELPER = "cap-servicekit"
OPERATIONS = ("append", "read", "index", "watch", "zip", "extract", "thumbnail",
              "pdf.create", "pdf.render", "classify")


def commands(commands):
    group = commands.add_parser("servicekit", help="build and exercise a private macOS file helper")
    actions = group.add_subparsers(dest="servicekit_command", required=True)
    for name, help_text in (("inspect", "check servicekit.json and manifest grants offline"),
                            ("build", "compile the helper for this app"),
                            ("run", "compile and send one JSON request from stdin")):
        parser = actions.add_parser(name, help=help_text)
        parser.add_argument("project", nargs="?", type=Path, default=Path.cwd())
        if name == "build":
            parser.add_argument("--app", action="store_true", help="also assemble a local ad hoc signed app")
        if name == "inspect":
            parser.add_argument("--json", action="store_true")
        parser.set_defaults(servicekit_action=execute)


def _policy(pairs):
    if len(pairs) != 1 or pairs[0][0] != "operations":
        raise ValueError("Expected only an operations array in servicekit.json.")
    return dict(pairs)


def report(project):
    import cli

    config = cli.config_for(project)
    if HELPER not in config.get("services", {}).get("process", []):
        raise cli.Problem(f"Add {HELPER} to services.process in capillary.json.")
    policy = cli.local(project, "servicekit.json")
    if not policy.is_file() or policy.stat().st_size > 4096:
        raise cli.Problem("Expected a regular servicekit.json up to 4 KiB.")
    try:
        spec = json.loads(policy.read_text(encoding="utf-8"), object_pairs_hook=_policy)
    except RecursionError:
        raise cli.Problem("Expected a flat operations list in servicekit.json.") from None
    ops = spec.get("operations") if isinstance(spec, dict) else None
    if (not isinstance(ops, list) or not ops or any(op not in OPERATIONS for op in ops)
            or len(set(ops)) != len(ops)):
        raise cli.Problem("Use distinct operations in servicekit.json from " + ", ".join(OPERATIONS))
    return {"id": config["id"], "helper": HELPER, "operations": ops, "platform": "macos"}


def _compile(config, binary, *, test=False):
    # Both substitutions are validated against closed alphabets before compilation.
    flags = [f'-DAPP_ID=@"{config["id"]}"',
             '-DGRANTS=@"' + ",".join(config["operations"]) + '"']
    if test:
        flags.append("-DSERVICEKIT_TEST=1")
    frameworks = ["Foundation", "CoreGraphics", "ImageIO", "CoreText"]
    if "classify" in config["operations"]:
        flags.append("-DCLASSIFY=1")
        frameworks.append("Vision")
    subprocess.run(["/usr/bin/xcrun", "clang", "-O2", "-fobjc-arc", "-Wall", "-Werror",
                    "-mmacosx-version-min=15", *flags, SOURCE / "main.m", SOURCE / "media.m",
                    SOURCE / "zip.m", "-larchive", "-o", binary,
                    *(arg for name in frameworks for arg in ("-framework", name))], check=True)


def _publish(target, helper, bundle):
    # Keep the old app in staging until the new helper has also been published.
    if bundle is None:
        helper.replace(target / HELPER)
        return
    previous = helper.parent / ".previous"
    app = target / bundle.name
    if app.exists():
        app.rename(previous)
    try:
        bundle.rename(app)
        helper.replace(target / HELPER)
    except OSError:
        if not bundle.exists():
            app.rename(bundle)
        if previous.exists():
            previous.rename(app)
        raise


def execute(args):
    import cli

    project = args.project.resolve()
    config = report(project)
    if args.servicekit_command == "inspect":
        print(json.dumps(config, indent=2) if args.json else
              f'{config["id"]} • macOS • {HELPER} • ' + ", ".join(config["operations"]))
        return
    if cli.SYSTEM != "macos":
        raise cli.Problem("ServiceKit requires macOS 15+ and Xcode Command Line Tools.")
    cli.verify_platform()
    if args.servicekit_command == "run":
        request = sys.stdin.buffer.read(1048577)
        if len(request) > 1048576:
            raise cli.Problem("Keep the request within 1 MiB.")
        # Never execute a pre-existing binary from the project or a stale policy.
        with tempfile.TemporaryDirectory() as tmp:
            binary = Path(tmp) / HELPER
            _compile(config, binary)
            reply = subprocess.run([binary], input=request, stdout=subprocess.PIPE, timeout=5,
                                   check=True).stdout
        sys.stdout.buffer.write(reply)
        return 0 if json.loads(reply)["ok"] else 1

    target = cli.local(project, ".capillary/servicekit")
    target.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target) as tmp:
        helper = Path(tmp) / HELPER
        _compile(config, helper)
        bundle = None
        outputs = [(helper, target / HELPER)]
        if args.app:
            bundle, exe = cli.build(project, dev_output=Path(tmp))
            shutil.copy2(helper, exe.parent / HELPER)
            cli.run("codesign", "--force", "--sign", "-", exe.parent / HELPER)
            cli.run("codesign", "--force", "--sign", "-", bundle)
            cli.run("codesign", "--verify", "--strict", "--deep", bundle)
            outputs.append((bundle, target / bundle.name))
        with cli.locked(project):
            if config != report(project):
                raise cli.Problem("ServiceKit configuration changed during the build. Rebuild the helper.")
            for source, dest in outputs:
                matches = dest.is_file() if source.is_file() else dest.is_dir()
                if cli.linked(dest) or (dest.exists() and not matches):
                    raise cli.Problem(f"Unexpected ServiceKit output: {dest}")
            _publish(target, helper, bundle)
        for _, dest in outputs:
            print(f"Built {dest}")
