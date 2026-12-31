"""Capillary project workflows. The packaged app never loads Python."""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import platform
import plistlib
import re
import shlex
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import compute
import tasks
import scalars
import plain
import database
import native_cache
import registry
import scaffolds
import diagnostics
import multibuild
import plugins
import plugin_build
import publishing
import typescript
import distribution
import features
import signing
import updates
import windows

if os.name == "nt":
    import msvcrt
else:
    import fcntl

ROOT = Path(__file__).resolve().parents[1]
BLOOD_VERSION = "0.0.26"
VERSION = (ROOT / "VERSION").read_text(encoding="ascii").strip()
SYSTEM = {"darwin": "macos", "win32": "windows"}.get(sys.platform, sys.platform)
DEFAULT = ROOT / "templates/basic"
TEMPLATES = {"counter": DEFAULT, "notes": ROOT / "templates/notes", "pace": ROOT / "examples/pace", "ink": ROOT / "examples/ink"}
TEMPLATES["tally"] = ROOT / "templates/vanilla"
TEMPLATES.update({key: ROOT / "templates" / key for key in scaffolds.VITE})
TEMPLATES["ledger"] = ROOT / "examples/ledger"
ENGINES = ("dataset", "search", "scene")
# Blood --opt, Clang, MSVC. Keep the actual flags in the compiler cache keys.
PROFILES = {
    "compact": ("z", "-Oz", "/O1"),
    "balanced": ("s", "-Os", "/O1"),
    "performance": ("3", "-O3", "/O2"),
}
DEFAULT_PROFILE = "balanced"
MODULES = {"application": ("application.js", "application.d.ts"), "grid": ("grid.js", "grid.css", "grid.d.ts"),
           "cloud": ("cloud.js", "cloud.d.ts")}
for example in ("torrent", "pulse", "plain", "trace", "compute", "buffers", *ENGINES):
    TEMPLATES[example] = ROOT / "examples" / example
NATIVE = ROOT / "native"
MAX_WEB_FILE = 32 * 1024 * 1024


class Problem(Exception):
    """An actionable project or toolchain error."""


def run(*args, cwd=None, capture=False, **kwargs):
    return subprocess.run([str(a) for a in args], cwd=cwd, check=True, encoding="utf-8",
                          stdout=subprocess.PIPE if capture else None, **kwargs).stdout


def blood():
    if SYSTEM == "windows":
        fallback = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local")) / "Programs/Blood/bin/blood.exe"
    else:
        fallback = Path.home() / ".blood/bin/blood"
    path = os.environ.get("BLOOD") or shutil.which("blood") or fallback
    if path == fallback and not fallback.is_file():
        import onboarding
        path = onboarding.cached_blood()
    if not Path(path).is_file() or not os.access(path, os.X_OK):
        raise Problem(f"Install Blood {BLOOD_VERSION} from https://github.com/anomalyco/blood/releases"
                      f"/tag/v{BLOOD_VERSION} or set BLOOD to its executable.")
    return str(Path(path).resolve())


def verify_platform(native=False):
    if SYSTEM == "macos" and platform.machine() != "arm64":
        raise Problem("Blood on macOS needs Apple Silicon. Use an arm64 terminal.")
    if SYSTEM == "macos" and int(platform.mac_ver()[0].split(".")[0]) < 15:
        raise Problem("Capillary requires macOS 15 or later.")
    if SYSTEM == "windows":
        if (platform.machine().lower() not in ("amd64", "x86_64", "x64")
                or (os.name == "nt" and sys.getwindowsversion().major < 10)):
            raise Problem("Capillary requires Windows 10 or 11 x64.")
        if (os.environ.get("VSCMD_ARG_TGT_ARCH", "").lower() not in ("x64", "amd64")
                or not all(shutil.which(tool) for tool in ("cl.exe", "rc.exe"))):
            raise Problem("Open the Visual Studio 2022 x64 Developer Shell with C++ tools and the Windows SDK.")
        if not shutil.which("lld-link.exe") or not shutil.which("clang.exe"):
            raise Problem("Install LLVM with Clang 16+ and lld-link and add its bin directory to PATH.")
        return
    if SYSTEM not in ("macos", "linux"):
        raise Problem("Capillary currently builds on macOS, Linux and Windows x64.")
    if not shutil.which("clang"):
        raise Problem("Install Clang. On macOS, run xcode-select --install.")
    if native:
        plain.verify_platform(SYSTEM, Problem)
    elif SYSTEM == "linux":
        if not shutil.which("pkg-config") or subprocess.call(
            ["pkg-config", "--exists", "webkit2gtk-4.1 >= 2.40", "json-glib-1.0"]
        ):
            raise Problem("Install pkg-config, libwebkit2gtk-4.1-dev (2.40+) and libjson-glib-dev.")


def doctor(native=False):
    print(f"Capillary {VERSION} · {SYSTEM} {platform.machine()} · Python {platform.python_version()}")
    version = run(blood(), "--version", cwd=ROOT, capture=True).strip()
    print(version)
    if version.split()[:2] != ["blood", BLOOD_VERSION]:
        raise Problem(f"Expected Blood {BLOOD_VERSION}. Check BLOOD and run blood toolchain list.")
    verify_platform(native=native)
    clang = run("clang", "--version", capture=True).splitlines()[0]
    print(clang)
    if SYSTEM in ("linux", "windows"):
        match = re.search(r"clang version (\d+)", clang)
        if match and int(match.group(1)) < 16:
            raise Problem("Install Clang 16 or newer.")
    if native:
        print("Native widget toolchain ready.")
    elif SYSTEM == "windows":
        from windows_deps import dependencies
        sdk, json_dir = dependencies()
        print(f"WebView2 SDK {sdk}\nJSON headers {json_dir}")
        version = windows.runtime_version()
        if not version:
            raise Problem("Install the Microsoft Edge WebView2 Evergreen Runtime to run desktop apps.")
        print("WebView2 Runtime " + version)
    elif SYSTEM == "linux":
        print("WebKitGTK " + run("pkg-config", "--modversion", "webkit2gtk-4.1", capture=True).strip())
    else:
        print("macOS SDK " + run("xcrun", "--show-sdk-version", capture=True).strip())
    print(f"Build tools ready. Projects use Blood {BLOOD_VERSION}.")


def relative_path(value):
    return (isinstance(value, str) and value and not Path(value).is_absolute()
            and "\0" not in value and "\\" not in value
            and all(part and not part.startswith(".") and (SYSTEM != "windows" or windows.valid_component(part))
                    for part in value.split("/")))


def optimization(config, mode="release", profile=None):
    """Resolve Blood and host flags without writing defaults or overrides to the manifest."""
    name = config.get("profile", DEFAULT_PROFILE) if profile is None else profile
    if not isinstance(name, str) or name not in PROFILES:
        raise Problem("'profile' must be one of " + ", ".join(PROFILES) + ".")
    if mode == "release":
        blood_opt, clang, msvc = PROFILES[name]
    else:
        blood_opt, clang, msvc = ("1" if mode == "dev" else "s"), "-O2", "/O1"
    return blood_opt, msvc if SYSTEM == "windows" else clang


def validate(config):
    if not isinstance(config, dict):
        raise Problem("capillary.json must be an object.")
    for key in ("name", "id", "version"):
        if not isinstance(config.get(key), str):
            raise Problem(f"capillary.json needs a string called '{key}'.")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 _-]{0,62}", config["name"]) or config["name"].endswith(" "):
        raise Problem("Use a 1–63 character app name with letters, digits, spaces, hyphens or underscores.")
    if SYSTEM == "windows" and not windows.valid_component(config["name"]):
        raise Problem("Choose an app name that isn't a reserved Windows device name.")
    if len(config["id"]) > 180 or not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9-]*(?:\.[a-zA-Z][a-zA-Z0-9-]*)+", config["id"]):
        raise Problem("Use a reverse DNS id such as dev.example.notes.")
    if SYSTEM == "windows" and not windows.valid_component(config["id"]):
        raise Problem("Choose an app id that isn't a reserved Windows device name.")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", config["version"]):
        raise Problem("Use a three-part version such as 0.1.0.")
    for key in ("frontend", "icon"):
        if key in config and not relative_path(config[key]):
            raise Problem(f"'{key}' must be a relative project path.")
    packages = config.get("packages", [])
    if (not isinstance(packages, list) or not all(relative_path(p) for p in packages)
            or len({p.casefold() if SYSTEM == "windows" else p for p in packages}) != len(packages)):
        raise Problem("'packages' must be an array of distinct project-relative directories.")
    if "plugins" in config:
        import plugin_install
        plugin_install.validate(config)
    if "icon" in config and not config["icon"].endswith((".png", ".icns")):
        raise Problem("The optional icon must be a 1024 × 1024 PNG or a macOS .icns file.")
    if "updates" in config:
        updates.validate(config["updates"])
    features.validate(config)
    compute.validate(config)
    tasks.validate(config)
    if "scalarReads" in config:
        scalars.validate(config["scalarReads"])
    if "buffers" in config:
        import buffers
        buffers.validate(config)
    modules = config.get("modules", [])
    if (not isinstance(modules, list) or any(not isinstance(m, str) or m not in MODULES for m in modules)
            or len(modules) != len(set(modules))):
        raise Problem("Choose unique modules from " + ", ".join(MODULES))
    engines = config.get("engines", [])
    if not isinstance(engines, list) or any(engine not in ENGINES for engine in engines) or len(set(engines)) != len(engines):
        raise Problem("Choose unique engines from " + ", ".join(ENGINES))
    if config.get("renderer", "web") not in ("native", "web"):
        raise Problem("renderer must be native or web.")
    if config.get("renderer") == "native":
        conflicts = config.keys() & {"desktop", "services", "updates", "buffers", "compute", "tasks", "frontend", "modules"}
        if conflicts:
            raise Problem("Native-only mode does not support " + ", ".join(sorted(conflicts)))
    if "trace" in config and type(config["trace"]) is not bool:
        raise Problem("trace must be a boolean.")
    optimization(config)
    allowed = {"name", "id", "version", "profile", "frontend", "icon", "packages", "plugins", "updates",
                               "desktop", "services", "compute", "tasks", "buffers", "engines", "renderer", "trace", "scalarReads", "modules"}
    unknown = config.keys() - allowed
    if unknown:
        from difflib import get_close_matches
        message = "Unknown capillary.json settings: " + ", ".join(sorted(unknown))
        if len(unknown) == 1:
            match = get_close_matches(next(iter(unknown)), sorted(allowed), n=1, cutoff=0.7)
            if match:
                message += f". Did you mean '{match[0]}'?"
        raise Problem(message)
    return config


def config_for(project):
    manifest = local(project.resolve(), "capillary.json")
    if not manifest.is_file():
        raise Problem(f"No capillary.json in {project}. Run capillary new MyApp to create a project.")
    try:
        config = json.loads(manifest.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise Problem(f"{manifest}:{error.lineno}:{error.colno}: {error.msg}") from error
    return validate(config)


def write_types(folder):
    renderer = ROOT / "renderer"
    source = (renderer / "capillary.d.ts").read_text(encoding="utf-8")
    source = re.sub(r'^/// <reference path="([a-z]+\.d\.ts)" />$',
                    lambda match: (renderer / match[1]).read_text(encoding="utf-8"),
                    source, flags=re.MULTILINE)
    (folder / "capillary.d.ts").write_text(source, encoding="utf-8")


def scaffold(args):
    dest = args.project.absolute()
    if SYSTEM == "windows" and not windows.valid_component(dest.name):
        raise Problem(f"Invalid Windows project directory: {dest}")
    if dest.exists() or linked(dest):
        raise Problem(f"{dest} already exists. Choose a new directory.")
    name = args.name or dest.name
    slug = re.sub("[^a-z0-9-]", "", name.lower())
    if not slug or not slug[0].isalpha():
        slug = "app" + slug
    template = TEMPLATES[args.template]
    original = config_for(template)
    config = validate({**original, "name": name, "id": args.id or f"local.capillary.{slug}", "version": "0.1.0"})
    framework = getattr(args, "framework", None)
    managed = getattr(args, "command", None) == "create"
    if hasattr(args, "capabilities"):
        scaffolds.configure(args, config, template)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        folder = Path(tmp) / "app"
        ignored = [".capillary", ".DS_Store", "__pycache__", "node_modules"]
        if args.template == "tally":
            ignored.extend(("ui", "vite.config.js", "package*.json"))
        shutil.copytree(template, folder, ignore=shutil.ignore_patterns(*ignored))
        for filename in ("src/main.blood", "web/index.html"):
            path = folder / filename
            if original.get("renderer") == "native" and filename == "web/index.html":
                continue
            source = path.read_text(encoding="utf-8")
            source = source.replace('"' + original["name"] + '"', '"' + name + '"')
            source = source.replace('"' + original["name"] + ' — ', '"' + name + ' — ')
            source = source.replace("<title>" + original["name"] + "</title>", "<title>" + name + "</title>")
            path.write_text(source, encoding="utf-8")
        (folder / "capillary.json").write_text(json.dumps(config, indent=2) + "\n")
        setup = ""
        if original.get("renderer") == "native":
            edit = ("Edit the widgets and command handlers in `src/main.blood`. "
                    "Use `capillary smoke` to run the steps in `tests/smoke.json`.")
        else:
            write_types(folder)
            edit = ("Edit `src/main.blood` for commands, windows and permissions. The local UI lives in `web/`. "
                    "Web edits reload in place. Use `capillary smoke` to test the webview.")
        if framework in scaffolds.VITE:
            setup = "npm ci --ignore-scripts\nnpm run build\ncapillary smoke\n"
            edit = (f"Edit `ui/` for {framework.capitalize()} and `src/main.blood` for native commands and permissions. "
                    "The initial `web/` is a plain JavaScript preview. **Vite replaces all of `web/` on each build.** "
                    "Use a current Node.js LTS and review dependencies before installing. "
                    "Commit `ui/`, the Vite configuration and both npm manifests. Rebuild after cloning and before "
                    "packaging. Run `npm run watch` alongside `capillary dev` for live edits.")
        (folder / ".gitignore").write_text(".capillary/\n.DS_Store\n")
        doctor_command = "capillary doctor --native" if original.get("renderer") == "native" else "capillary doctor"
        repo = "https://github.com/dgtlss/capillary-sdk"
        example = TEMPLATES[framework] if args.template == "tally" and framework in scaffolds.VITE else template
        guide = f"{repo}/tree/main/{example.relative_to(ROOT).as_posix()}"
        commands = f"{doctor_command}\ncapillary inspect\n{setup}capillary dev"
        if managed:
            commands = "capillary dev"
            edit = scaffolds.development(folder, args.template, framework, edit)
        (folder / "README.md").write_text(
            f"# {name}\n\nBuilt with [Capillary {VERSION}]({repo}) and Blood {BLOOD_VERSION}. "
            f"Start with the [{original['name']} example]({guide}).\n\n"
            "With the Capillary SDK on your PATH, run these commands from this directory.\n\n"
            f"```sh\n{commands}\n```\n\n"
            f"{edit} Run `capillary test` for Blood tests.\n\n"
            "Then run `capillary package` and look in `.capillary/release/` for the app and its archive.\n",
            encoding="utf-8",
        )
        if getattr(args, "permissions", None):
            scaffolds.grant(folder, args.template, args.permissions)
        if framework in scaffolds.VITE:
            scaffolds.frontend(folder, framework, args.template, name)
        folder.rename(dest)
    if SYSTEM == "windows":
        change_dir, command = f'cd /d "{dest}"', f'"{ROOT / "capillary.cmd"}"'
    else:
        change_dir, command = f"cd {shlex.quote(str(dest))}", shlex.quote(str(ROOT / "capillary"))
    print(f"Created {dest}")
    if managed:
        launcher = shutil.which("capillary")
        if launcher and Path(launcher).resolve().parent == ROOT:
            command = "capillary"
        if framework in scaffolds.VITE:
            print("Edit ui/. Dev installs locked dependencies and replaces web/ with Vite output.")
        print(f"  {change_dir}\n  {command} dev")
        return
    if framework in scaffolds.VITE:
        print(f"Offline preview ready. Build {framework} from ui/ with Node.js LTS. Vite replaces web/.")
    print(f"  {change_dir}")
    if framework in scaffolds.VITE:
        print("  npm ci --ignore-scripts\n  npm run build")
    print(f"  {command} dev")


def is_link(info):
    attributes = getattr(info, "st_file_attributes", 0)
    return stat.S_ISLNK(info.st_mode) or bool(attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def linked(path):
    try:
        return is_link(path.lstat())
    except FileNotFoundError:
        return False


def local(project, name):
    path = project
    for part in name.split("/"):
        if (part in ("", ".", "..") or "\\" in part
                or (SYSTEM == "windows" and not windows.valid_component(part))):
            raise Problem(f"Invalid project path: {name}")
        path = path / part
        if linked(path):
            raise Problem(f"Project paths must not use links or reparse points: {name}")
    if path.resolve() != path or project not in path.parents:
        raise Problem(f"Project paths must stay inside the project: {name}")
    return path


def copy_tree(src, dest, web=False, prefix=""):
    if linked(src) or not src.is_dir():
        raise Problem(f"Missing or linked directory: {src}")
    dest.mkdir()
    for entry in sorted(src.iterdir()):
        if entry.name.startswith("."):
            continue
        if linked(entry):
            raise Problem(f"Refusing to package a link or reparse point: {entry}")
        if SYSTEM == "windows" and not windows.valid_component(entry.name):
            raise Problem(f"Unsupported Windows filename: {entry}")
        target = dest / entry.name
        relative = prefix + entry.name
        if web and (re.search(r'[\\:%?#\x00-\x1f\x7f]', entry.name)
                    or len(entry.name.encode()) > 255 or len(relative.encode()) > 1024):
            raise Problem(f"Unsupported web path: {relative}")
        if entry.is_dir():
            copy_tree(entry, target, web, relative + "/")
        elif entry.is_file():
            if web and entry.stat().st_size > MAX_WEB_FILE:
                raise Problem(f"Web file larger than 32 MiB: {entry}")
            shutil.copyfile(entry, target)
        else:
            raise Problem(f"Expected a regular file: {entry}")


@contextlib.contextmanager
def locked(project):
    output = local(project, ".capillary")
    output.mkdir(exist_ok=True)
    with local(project, ".capillary/lock").open("a+b") as lock:
        try:
            if os.name == "nt":
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (BlockingIOError, PermissionError):
            raise Problem("Another Capillary build is using this project.") from None
        yield output


def sync_sources(staged, work):
    """Preserve unchanged source inodes for Blood. Discard all other compiler outputs."""
    for old in work.iterdir():
        new = staged / old.name
        info = old.lstat()
        if is_link(info):
            if os.name == "nt" and info.st_file_attributes & stat.FILE_ATTRIBUTE_DIRECTORY:
                old.rmdir()
            else:
                old.unlink()
        elif stat.S_ISDIR(info.st_mode):
            if new.is_dir():
                sync_sources(new, old)
                new.rmdir()
            else:
                shutil.rmtree(old)
        elif (new.is_file() and stat.S_ISREG(info.st_mode) and info.st_nlink == 1
              and info.st_size == new.stat().st_size and old.read_bytes() == new.read_bytes()):
            new.unlink()
        else:
            old.unlink()
    for new in staged.iterdir():
        new.rename(work / new.name)


def stage_sources(project, output, config, *, installed=None):
    if installed is None:
        installed = plugin_build.installed(project, config)
    # Use a stable workspace path so Blood can incrementally compile changes.
    work = output / "workspace"
    if linked(work):
        raise Problem("Refusing a linked workspace.")
    with tempfile.TemporaryDirectory(dir=output) as staging:
        temp = Path(staging)
        sources = [(ROOT / "core", "core"), (ROOT / "bridge", "bridge"),
                   (ROOT / "tools/inspect", "inspect"), (project / "src", "app")]
        for engine in tasks.engines(config):
            sources.append((ROOT / "engine" / engine, engine))
        for index, path in enumerate(config.get("packages", [])):
            sources.append((local(project, path), f"lib{index}"))
        for source, name in sources:
            copy_tree(source, temp / name)
            if not (temp / name / "package.blood").is_file():
                raise Problem(f"Missing Blood manifest: {source / 'package.blood'}")
        compute.stage(temp, config)
        if "scalarReads" in config:
            scalars.stage(temp, config["scalarReads"])
        if {"scene", "dataset"}.intersection(config.get("engines", [])):
            abi = temp / "bridge/abi.blood"
            source = abi.read_text(encoding="utf-8")
            abi.write_text(source.replace("provide { std.sys.Host, Sink }",
                                          "provide { std.sys.Host, Sink, std.tasks.PoolTasks }"), encoding="utf-8")
        plugin_members = plugin_build.stage_blood(temp, installed, copy_tree)
        members = json.dumps([name for _, name in sources] + plugin_members)
        (temp / "workspace.blood").write_text(
            f'Workspace {{ toolchain: "{BLOOD_VERSION}", members: {members} }}\n')
        if work.exists():
            sync_sources(temp, work)
        else:
            temp.rename(work)
    return work


def declarations(work):
    options = ["--offline"] if (work / "plugin0").is_dir() else []
    return json.loads(run(blood(), "run", "inspector.main", *options, cwd=work, capture=True))


def check_declarations(config, spec):
    features.check_declarations(config, spec)
    tasks.check_declarations(config, spec)
    for name in config.get("scalarReads", {}):
        if not any(name in w["commands"] for w in spec["windows"]):
            raise Problem(f"scalarReads.{name} needs a matching Window.commands grant.")
    if config.get("renderer") == "native":
        plain.validate(spec, Problem)
    elif any(w.get("controls") for w in spec["windows"]):
        raise Problem("Window.controls requires the native renderer.")
    if any(w.get("compute") for w in spec["windows"]) and not config.keys() & {"compute", "tasks"}:
        raise Problem("Window.compute requires a compute or tasks configuration.")
    if "buffers" in config:
        import buffers
        buffers.check_declarations(config, spec)


def inspect_config(project, config=None):
    if config is None:
        config = config_for(project)
    with locked(project) as output:
        spec = declarations(stage_sources(project, output, config))
    check_declarations(config, spec)
    return spec


def inspect(project, as_json):
    config = config_for(project)
    spec = inspect_config(project, config)
    if as_json:
        print(json.dumps(spec, indent=2, ensure_ascii=False))
        return
    print(f"{config['name']} {config['version']} ({config['id']})")
    print("Quit on last close:", "yes" if spec["quit_on_last_close"] else "no")
    for window in spec["windows"]:
        state = "visible" if window["visible"] else "hidden"
        print(f"\n{window['id']} · {window['page']} · {window['width']} × {window['height']} · {state}")
        if window.get("compute"):
            print("  Compute:", ", ".join(window["compute"]))
        if window.get("states"):
            print("  Shared state:", ", ".join(window["states"]))
        print("  Commands:", ", ".join(window["commands"]) or "none")
        print("  Permissions:", ", ".join(window["permissions"]) or "none")
    if spec["menu"]:
        print("\nMenu items")
        for item in spec["menu"]:
            key = ("Shift+" if item["shift"] else "") + item["key"].upper()
            modifier = "Command" if SYSTEM == "macos" else "Control"
            shortcut = f" · {modifier}+{key}" if item["key"] else ""
            print(f"  {item['menu']} → {item['label']} ({item['id']}){shortcut}")


def check(project, tests):
    config = config_for(project)
    with locked(project) as output:
        work = stage_sources(project, output, config)
        for verb in (["check", "lint", "test"] if tests else ["check", "lint"]):
            options = ["--offline"] if config.get("plugins") and verb != "lint" else []
            run(blood(), verb, *options, cwd=work)
        check_declarations(config, declarations(work))


def plist(config):
    return {
        **features.mac_registration(config),
        "CFBundleName": config["name"], "CFBundleDisplayName": config["name"],
        "CFBundleExecutable": config["name"], "CFBundleIdentifier": config["id"],
        "CFBundlePackageType": "APPL", "CFBundleShortVersionString": config["version"],
        "CFBundleVersion": config["version"], "LSMinimumSystemVersion": "15.0",
        "NSHighResolutionCapable": True, "NSPrincipalClass": "NSApplication",
        **({"CFBundleIconFile": "App.icns"} if "icon" in config else {})
    }


def install_icon(source, resources, staging):
    if not source.is_file():
        raise Problem(f"Missing icon: {source}")
    if source.suffix == ".icns":
        if SYSTEM == "macos":
            run("iconutil", "-c", "iconset", source, "-o", staging / "Check.iconset")
            shutil.copyfile(source, resources / "App.icns")
        return
    with source.open("rb") as image:
        header = image.read(24)
    if (len(header) != 24 or header[:8] != b"\x89PNG\r\n\x1a\n" or header[12:16] != b"IHDR"
            or struct.unpack(">II", header[16:24]) != (1024, 1024)):
        raise Problem("Use a 1024 × 1024 PNG icon.")
    if SYSTEM == "linux":
        shutil.copyfile(source, resources / "App.png")
        return
    if SYSTEM == "windows":
        windows.install_icon(run, source, staging)
        return
    iconset = staging / "App.iconset"
    iconset.mkdir()
    for points in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            name = f"icon_{points}x{points}" + ("@2x" if scale == 2 else "") + ".png"
            pixels = points * scale
            if pixels == 1024:
                shutil.copyfile(source, iconset / name)
            else:
                run("sips", "-z", pixels, pixels, source, "--out", iconset / name, capture=True)
    run("iconutil", "-c", "icns", iconset, "-o", resources / "App.icns")


def binary(bundle, name):
    if SYSTEM == "windows":
        return bundle / (name + ".exe")
    return bundle / "Contents/MacOS" / name if SYSTEM == "macos" else bundle / name


def hybrid(spec):
    return any(w.get("titlebar", "standard") != "standard" or
               any(w.get(key) for key in ("toolbar", "sidebar", "settings", "vibrancy"))
               for w in spec["windows"])


def compile_native(work, exe, mode, *, host_opt, sparkle_sdk=None, desktop=False, services=False, hybrid=False,
                   shared_bridge=None, live=False, compute_flags=(), buffers=False, scalars_enabled=False, presence=False):
    if SYSTEM == "windows":
        windows.compile_host(run, NATIVE, work, exe, mode, host_opt=host_opt, desktop=desktop, services=services,
                             hybrid=hybrid, compute_flags=compute_flags, buffers=buffers, presence=presence)
        return
    inputs = [NATIVE / "runtime.c", NATIVE / "files.c"]
    flags = [host_opt, "-Wall", "-Werror", "-I", NATIVE, "-I", work,
             f"-DCAP_DEV={int(mode == 'dev')}", f"-DCAP_TEST={int(mode == 'smoke')}"]
    if presence:
        flags.append("-DCAP_PRESENCE=1")
    if scalars_enabled:
        flags.append("-DCAP_SCALARS=1")
    if compute_flags:
        flags.extend(compute_flags)
        inputs.append(NATIVE / "compute.c")
    if buffers:
        flags += ["-DCAP_BUFFERS=1", "-DCAP_BUFFER_SCHEMA=" + native_cache.digest(work / "buffer_config.h")]
        inputs.append(NATIVE / "buffer.c")
    if live:
        inputs.append(NATIVE / "live_blood.c")
        flags += ["-DCAP_LIVE=1", "-ldl"]
    if hybrid:
        flags += ["-DCAP_HYBRID=1"]
    if shared_bridge:
        flags += ["-DCAP_SHARED_BRIDGE=1", "-arch", "arm64", "-arch", "x86_64",
                  "-Wl,-rpath,@executable_path/../Frameworks"]
    if SYSTEM == "macos":
        inputs += sorted((NATIVE / "macos").glob("*.m"))
        if mode == "smoke":
            inputs.append(ROOT / "tests/macos.m")
        flags += ["-fobjc-arc", "-mmacosx-version-min=15", "-Wl,-dead_strip",
                  "-framework", "AppKit", "-framework", "WebKit"]
        # Use the smaller Objective-C message stubs for compact arm64 apps.
        if host_opt == "-Oz" and platform.machine() == "arm64" and not shared_bridge:
            flags.append("-Wl,-objc_stubs_small")
        libs = []
        if desktop:
            flags += ["-DCAP_DESKTOP=1", "-framework", "Quartz", "-framework", "Carbon",
                      "-framework", "ServiceManagement", "-framework", "UserNotifications"]
        if presence:
            flags += ["-framework", "LocalAuthentication"]
        if services:
            flags += ["-DCAP_SERVICES=1", "-framework", "Security", "-lsqlite3"]
        if sparkle_sdk is not None:
            flags += ["-DCAP_SPARKLE=1", "-F", sparkle_sdk, "-framework", "Sparkle",
                      "-Wl,-rpath,@executable_path/../Frameworks"]
    else:
        inputs += sorted((NATIVE / "linux").glob("*.c"))
        if mode == "smoke":
            inputs.append(ROOT / "tests/linux.c")
        libs = shlex.split(run("pkg-config", "--cflags", "--libs", "webkit2gtk-4.1", "json-glib-1.0", capture=True))
        libs += ["-lpthread", "-lm", "-Wl,--gc-sections"]
    if not (shared_bridge or sparkle_sdk or os.environ.get("CAPILLARY_NO_CACHE")):
        compile_flags = []
        iterator = iter([*flags, *libs])
        for flag in iterator:
            if flag == "-framework":
                next(iterator)
            elif not str(flag).startswith(("-Wl,", "-l", "-L")):
                compile_flags.append(flag)
        inputs = native_cache.objects(run, work, inputs, compile_flags) or inputs
    run("clang", *flags, *inputs, *(() if live else (shared_bridge or work / "libCapillary.a",)), *libs, "-o", exe)
    if mode == "release":
        run("strip", "-x" if SYSTEM == "macos" else "--strip-unneeded", exe)


def validate_pages(root, spec):
    for window in spec["windows"]:
        if not relative_path(window["page"]) or not (root / window["page"]).is_file():
            raise Problem(f"Missing entry page for {window['id']}: {window['page']}")


def install_bridge(resources, mode, windows=(), config=None, *, presence=False):
    config = config or {}
    bridge = ROOT / "renderer/bridge.js"
    if (mode == "release" and SYSTEM != "windows" and not presence
            and not config.get("engines") and not config.keys() & {"compute", "tasks"}):
        shutil.copyfile(bridge, resources / "bridge.js")
        return
    installer = bridge.read_text(encoding="utf-8")
    if presence:
        code = (ROOT / "renderer/presence.js").read_text(encoding="utf-8")
        installer = installer.replace("/* CAP_PRESENCE */", code)
    if config.keys() & {"compute", "tasks"}:
        code = (ROOT / "renderer/compute.js").read_text(encoding="utf-8")
        installer = installer.replace("/* CAP_COMPUTE */", code)
        installer = tasks.install_bridge(installer, config)
    for engine in config.get("engines", []):
        extension = (ROOT / "renderer" / (engine + ".js")).read_text(encoding="utf-8")
        installer = "((metadata) => {\n" + extension + "\n(metadata);\n" + installer + "\n(metadata);\n})"
    if mode == "dev":
        inspector = (ROOT / "renderer/inspector.js").read_text(encoding="utf-8")
        grants = [{k: w[k] for k in ("id", "commands", "permissions")} for w in windows]
        installer = ("((metadata) => {\n" + inspector + "\n(metadata, " + json.dumps(grants)
                     + ", (globalThis, metadata) => {\n" + installer + "\n(metadata);\n});\n})")
    if mode != "release":
        diagnostics = (ROOT / "renderer/diagnostics.js").read_text(encoding="utf-8")
        if mode == "dev":
            hot = (ROOT / "renderer/hot.js").read_text(encoding="utf-8")
            diagnostics = hot + "\n(metadata);\n" + diagnostics
        installer = ("((metadata) => {\n" + diagnostics + "\n(metadata);\n"
                     + installer + "\n(metadata);\n})")
    if SYSTEM == "windows":
        transport = (NATIVE / "windows/transport.js").read_text(encoding="utf-8")
        installer = "((metadata) => {\n" + transport + "\n" + installer + "\n(metadata);\n})"
    (resources / "bridge.js").write_bytes(installer.encode("utf-8"))


def build(project, mode="release", *, profile=None, archive=False, dev_output=None, signer=None, release=None, live_dir=None):
    config = config_for(project)
    blood_opt, host_opt = optimization(config, mode, profile)
    native = config.get("renderer") == "native"
    verify_platform(native=native)
    if live_dir and (native or config.keys() & {"compute", "tasks"}):
        raise Problem("Use plain dev for native or compute projects.")
    channel = getattr(release, "channel", "stable")
    if release and "updates" in config:
        config["updates"]["url"] = updates.channel_url(config, channel)
    if release and "updates" in config and SYSTEM == "windows":
        updates.windows_identity(config, "")
        if not shutil.which("makeappx.exe"):
            raise Problem("Install Windows SDK MakeAppx to build automatic updates.")
    with locked(project) as output:
        installed = plugin_build.installed(project, config)
        work = stage_sources(project, output, config, installed=installed)
        # Blood 0.0.26 emits a DLL and its import library on Windows.
        kind, library = ("cdylib", "Capillary.dll") if SYSTEM == "windows" else ("staticlib", "libCapillary.a")
        declared = None
        if blood_opt == "z" and mode == "release":
            import state
            declared = declarations(work)
            if not any(window.get("states") for window in declared["windows"]):
                state.compact(work)
        if live_dir:
            import live_blood
            live_blood.publish(work, live_dir)
        else:
            options = ["build", "bridge", "--emit", kind, "--emit-header", "Capillary.h", "--opt", blood_opt, "-o", library]
            if installed:
                options.append("--offline")
            if SYSTEM == "macos" and mode == "release" and not (signer or release or archive):
                declared = native_cache.build_bridge(run, work, blood(), options, declarations)
            else:
                run(blood(), *options, cwd=work)
        name = config["name"]
        folder = name + (".app" if SYSTEM == "macos" else "")
        if release:
            target = release.output_dir or local(project, ".capillary/distribution" + ("" if channel == "stable" else "/" + channel))
            if linked(target):
                raise Problem("Refusing a linked output directory.")
            target = target.resolve()
        else:
            target = dev_output or local(project, f".capillary/{mode}")
        target.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target, prefix=".capillary-build-") as staging:
            bundle = Path(staging) / folder
            resources = bundle / ("Contents/Resources" if SYSTEM == "macos" else "resources")
            exe = binary(bundle, name)
            resources.mkdir(parents=True)
            exe.parent.mkdir(parents=True, exist_ok=True)
            web = local(project, config.get("frontend", "web"))
            if not native:
                copy_tree(web, resources / "web", web=True)
                stage_modules(resources / "web", config)
                plugin_build.stage_web(resources / "web", installed, copy_tree)
            info = {k: config[k] for k in ("id", "name", "version", "services", "desktop") if k in config}
            if SYSTEM == "macos" and config.get("scalarReads") and not live_dir and not native:
                info["scalarReads"] = list(config["scalarReads"])
            if release:
                info["channel"] = channel
                if getattr(release, "notes_text", None):
                    info["releaseNotes"] = release.notes_text
                if "updates" in config:
                    info["updater"] = "sparkle" if SYSTEM == "macos" else "appinstaller"
                    if SYSTEM == "windows":
                        info["installerUrl"] = updates.url(config, config["id"] + ".appinstaller")
            (resources / "app.json").write_text(json.dumps(dict(info, platform=SYSTEM)))
            if declared is None:
                declared = declarations(work)
            presence = not native and any("UserPresence" in w.get("permissions", []) for w in declared["windows"])
            if not native:
                install_bridge(resources, mode, declared["windows"] if mode == "dev" else (), config, presence=presence)
            if "buffers" in config:
                import buffers
                buffers.install(project, config, declared, work, resources)
            native_options = {k: True for k in ("desktop", "services") if config.get(k)}
            if presence:
                native_options["presence"] = True
            if "scalarReads" in info:
                native_options["scalars_enabled"] = True
            if config.keys() & {"compute", "tasks"}:
                native_options["compute_flags"] = compute.flags(config)
            if "buffers" in config:
                native_options["buffers"] = True
            if SYSTEM == "macos":
                metadata = plist(config)
                if release and "updates" in config:
                    import sparkle
                    metadata.update(sparkle.prepare(run, bundle, config, signer))
                    native_options["sparkle_sdk"] = bundle.parent / ".sparkle"
                (bundle / "Contents/Info.plist").write_bytes(plistlib.dumps(metadata))
            elif SYSTEM == "windows" and not native:
                shutil.copyfile(NATIVE / "windows/NOTICES.txt", resources / "NOTICES.txt")
            if "icon" in config:
                install_icon(local(project, config["icon"]), resources, Path(staging))
            if hybrid(declared):
                native_options["hybrid"] = True
            if live_dir:
                native_options["live"] = True
            if native:
                plain.validate(declared, Problem)
                plain.compile_host(run, NATIVE, work, exe, mode, host_opt=host_opt)
            else:
                compile_native(work, exe, mode, host_opt=host_opt, **native_options)
            helpers = plugin_build.compile_helpers(run, installed, SYSTEM, exe, host_opt, signer)
            if SYSTEM == "macos":
                run("codesign", "--force", "--sign", "-", bundle)
                run("codesign", "--verify", "--strict", bundle)
            spec = json.loads(run(exe, "--capillary-describe", capture=True, env=live_environment(live_dir)))
            if hybrid(declared) != hybrid(spec):
                raise Problem("Window declarations changed during the build. Keep configure() deterministic.")
            if not native:
                validate_pages(resources / "web", spec)
            check_declarations(config, spec)
            if release:
                distribution.assemble(run, SYSTEM, bundle, release, signer)
                if SYSTEM == "macos" and "updates" in config:
                    # BinaryDelta requires distributable permissions even under a private umask.
                    for path in [bundle, *bundle.rglob("*")]:
                        if not path.is_symlink():
                            path.chmod(0o755 if path.is_dir() or path.stat().st_mode & 0o111 else 0o644)
            if signer:
                if SYSTEM == "windows":
                    expected = {exe, bundle / "Capillary.dll", *helpers.values()}
                    if release:
                        expected.update(bundle / helper.name for helper in release.helper)
                    if set(signing.windows_files(bundle)) != expected:
                        raise Problem("Unexpected Windows binaries in signing directory.")
                signing.sign(run, SYSTEM, bundle, signer)
            plugin_build.report(installed, resources / "web", helpers)
            final = target / folder
            old = Path(staging) / ".previous"
            if archive:
                staged_archive, published = make_archive(bundle, target, config)
                if release:
                    distribution.check_output(published.with_suffix(".json"))
                    if SYSTEM == "macos":
                        distribution.check_output(published.with_suffix(".dmg"))
                app_id = None
                if signer and signer.notarize:
                    run("codesign", "--verify", "--strict", "--deep", bundle)
                    app_id = signing.notarize(run, bundle, staged_archive, signer.notarize)
                    staged_archive.unlink()
                    staged_archive, published = make_archive(bundle, target, config)
                if signer:
                    signing.verify_archive(run, SYSTEM, staged_archive, bundle, signer)
                if release:
                    return distribution.finish(run, SYSTEM, bundle, staged_archive, published, release, signer, app_id, config)
            if linked(final):
                raise Problem("Refusing a linked output directory.")
            if final.exists():
                final.rename(old)
            try:
                bundle.rename(final)
                if archive:
                    staged_archive.replace(published)
            except OSError:
                if final.exists() and not bundle.exists():
                    final.rename(bundle)
                if old.exists():
                    old.rename(final)
                raise
        total = sum(p.stat().st_size for p in final.rglob("*") if p.is_file())
        if signer:
            print("Signed, notarized and verified." if signer.notarize else "Signed and verified.")
        print(f"Built {final} ({total:,} bytes)", flush=True)
        if archive:
            print(f"Packaged {published}")
        return final, binary(final, name)


def make_archive(bundle, target, config):
    # Both writers receive a fresh private path. A failed archiver never
    # truncates an existing release. The caller publishes under the build lock.
    arch = "x64" if SYSTEM == "windows" else platform.machine()
    base = f"{config['name']}-{config['version']}-{SYSTEM}-{arch}"
    published = target / (base + (".tar.gz" if SYSTEM == "linux" else ".zip"))
    if linked(published) or (published.exists() and not published.is_file()):
        raise Problem(f"Refusing to replace a linked or non-file archive: {published}")
    if SYSTEM == "macos":
        staged = bundle.parent / ".archive.zip"
        # A generic unzip extracts AppleDouble metadata as extra ._ files
        # inside the signed app, which causes strict signature checks to fail.
        run("ditto", "-c", "-k", "--norsrc", "--keepParent", bundle, staged)
    else:
        fmt = "zip" if SYSTEM == "windows" else "gztar"
        staged = Path(shutil.make_archive(str(bundle.parent / ".archive"), fmt,
                                          bundle.parent, bundle.name))
    return staged, published


def smoke(project, args):
    bundle, exe = build(project, "smoke")
    if config_for(project).get("renderer") == "native":
        return plain.smoke(run, exe, args, Problem, project)
    spec = json.loads(run(exe, "--capillary-describe", capture=True))
    target = args.window or next(w["id"] for w in spec["windows"] if w["visible"])
    if not any(w["id"] == target for w in spec["windows"]):
        raise Problem(f"Unknown test window: {target}")
    script = (args.script or project / "tests/smoke.js").resolve()
    if not args.script and not script.exists():
        script = ROOT / "tests/ready.js"
    if not script.is_file():
        raise Problem(f"Missing smoke script: {script}")
    if args.snapshot:
        args.snapshot.parent.mkdir(parents=True, exist_ok=True)
    reports = []
    for _ in range(args.repeat):
        with tempfile.TemporaryDirectory(prefix="capillary-smoke-") as folder:
            combined = Path(folder) / "smoke.js"
            combined.write_text((ROOT / "tests/driver.js").read_text(encoding="utf-8") + "\n"
                                + script.read_text(encoding="utf-8"), encoding="utf-8")
            env = dict(os.environ, CAP_TEST_DIR=folder, CAP_TEST_WINDOW=target, CAP_TEST_SCRIPT=str(combined))
            if args.snapshot:
                env["CAP_TEST_SNAPSHOT"] = str(args.snapshot.absolute())
            if args.appearance:
                env["CAP_TEST_APPEARANCE"] = args.appearance
            if args.minimum:
                env["CAP_TEST_MINIMUM"] = "1"
            run(exe, env=env, timeout=args.timeout, stderr=sys.stderr)
            result = Path(folder) / "result.json"
            if not result.is_file():
                raise Problem("App closed before the webview smoke test finished.")
            reports.append(json.loads(result.read_text(encoding="utf-8")))
            print(json.dumps(reports[-1], ensure_ascii=False))
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(reports, indent=2) + "\n")
    print(f"Smoke passed ({len(reports)} run(s)).")


def stamp(*roots):
    # Match copy_tree: skip whole hidden trees and record links without ever
    # traversing them. Directory mtimes would pick up hidden-file churn.
    values = []

    def visit(path, info):
        if stat.S_ISDIR(info.st_mode) and not is_link(info):
            values.append((path, info.st_mode, info.st_ino))
            with os.scandir(path) as entries:
                for entry in sorted(entries, key=lambda e: e.name):
                    if not entry.name.startswith("."):
                        visit(entry.path, entry.stat(follow_symlinks=False))
        else:
            values.append((path, info.st_mode, info.st_ino, info.st_mtime_ns, info.st_size))

    for root in roots:
        try:
            info = root.lstat()
        except FileNotFoundError:
            continue
        visit(str(root), info)
    return values


def stop(child):
    if child and child.poll() is None:
        # Closing the private control pipe asks the host to drain the queue.
        try:
            child.stdin.close()
        except BrokenPipeError:
            pass
        try:
            child.wait(timeout=4)
        except subprocess.TimeoutExpired:
            child.terminate()
            try:
                child.wait(timeout=2)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


def stage_modules(web, config):
    for module in config.get("modules", []):
        target = web / "capillary-modules"
        target.mkdir(exist_ok=True)
        for name in MODULES[module]:
            if (target / name).exists():
                raise Problem(f"Module would overwrite capillary-modules/{name}. Use either local or bundled modules.")
            shutil.copyfile(ROOT / "renderer" / name, target / name)


def refresh(web, live, spec, config=None, installed=()):
    # Publish only complete trees. The signed bundle remains intact, and an
    # interrupted front-end build cannot replace the last usable entry page.
    with tempfile.TemporaryDirectory(dir=live.parent) as tmp:
        fresh = Path(tmp) / "web"
        copy_tree(web, fresh, web=True)
        stage_modules(fresh, config or {})
        plugin_build.stage_web(fresh, installed, copy_tree)
        validate_pages(fresh, spec)
        backup = Path(tmp) / "old"
        if live.exists():
            live.rename(backup)
        try:
            fresh.rename(live)
        except OSError:
            if backup.exists():
                backup.rename(live)
            raise


def web_changes(web, previous, current):
    def snapshot(entries):
        return {Path(path).relative_to(web).as_posix(): attributes for path, *attributes in entries
                if not stat.S_ISDIR(attributes[0])}
    old, new = snapshot(previous), snapshot(current)
    return sorted(key for key in old.keys() | new.keys() if old.get(key) != new.get(key))


def send_update(child, live, sequence, **fields):
    packet = json.dumps(dict(fields, id=sequence))
    if len(packet) > 60000:
        packet = json.dumps(dict(files=[], id=sequence))
    temporary = live.parent / "hot.tmp"
    temporary.write_bytes(packet.encode("utf-8"))
    temporary.replace(live.parent / "hot.json")
    child.stdin.write(b"r")
    child.stdin.flush()


def live_environment(live_dir):
    return dict(os.environ, CAP_LIVE_DIR=str(live_dir)) if live_dir else None


def develop(project, swap=None, *, vite=True, auto_install=True, profile=False):
    import onboarding

    config = config_for(project)
    options = onboarding.settings(project)
    vite = vite and options.get("vite", False)
    if swap is None:
        swap = (options.get("live", False) and config.get("renderer") != "native"
                and not config.keys() & {"compute", "tasks"})
    frontend_attempt = None
    frontend_ready = False
    if swap and SYSTEM == "windows":
        print("Live Blood reload uses process restarts on Windows.")
        swap = False
    live_dir = None
    child = None
    active = attempted = last_error = None
    sequence, previous = 0, []
    with tempfile.TemporaryDirectory(prefix="capillary-dev-") as tmp:
        live = Path(tmp) / "web"
        # Windows locks the running EXE and DLL. Build into the inactive
        # directory and switch only after the replacement passes validation.
        slots = [Path(tmp) / "a", Path(tmp) / "b"] if SYSTEM == "windows" else [None]
        try:
            while not child or child.poll() is None:
                if child:
                    time.sleep(0.012)
                try:
                    config = config_for(project)
                    web = local(project, config.get("frontend", "web"))
                    if vite:
                        sources = onboarding.frontend_inputs(project)
                        if sources != frontend_attempt:
                            frontend_attempt = sources
                            frontend_ready = False
                            onboarding.build_frontend(project, web, auto_install)
                            frontend_ready = True
                            # An edit can restore the exact previous output after a failed build.
                            if child and last_error:
                                attempted = None
                        if not frontend_ready:
                            continue
                    if profile:
                        print("Profiling one smoke launch before dev…", flush=True)
                        if main(["profile", str(project), "--repeat", "1"]):
                            return 1
                        profile = False
                    inputs = [project / "capillary.json", ROOT / "core", ROOT / "bridge", ROOT / "renderer", NATIVE]
                    if config.get("plugins"):
                        inputs.extend((project / "capillary.lock", project / "capillary_plugins"))
                    inputs.extend(ROOT / "engine" / e for e in tasks.engines(config))
                    inputs.extend(local(project, b["file"]) for b in config.get("buffers", {}).values() if "file" in b)
                    if "icon" in config:
                        inputs.append(local(project, config["icon"]))
                    packages = [local(project, path) for path in config.get("packages", [])]
                    native = (stamp(*inputs), stamp(project / "src", *packages))
                    no_web = config.get("renderer") == "native"
                    current = (native, [] if no_web else stamp(web))
                    if current == attempted:
                        continue
                    attempted = current
                    if child and swap and native[0] == active[0] and native != active:
                        import live_blood
                        live_blood.rebuild(project, config, live_dir)
                        active = native
                        print("Published Blood candidate. The next dispatch will validate the session.", flush=True)
                        if current[1] == previous:
                            sequence += 1
                            send_update(child, live, sequence, blood=True)
                            last_error = None
                            continue
                    if child and native == active:
                        refresh(web, live, spec, config, plugin_build.installed(project, config))
                        sequence += 1
                        changed = web_changes(web, previous, current[1])
                        if changed:
                            send_update(child, live, sequence, files=changed)
                            print("Reloaded web assets. Blood state preserved.", flush=True)
                        else:
                            send_update(child, live, sequence, blood=True)
                    else:
                        candidate = Path(tempfile.mkdtemp(dir=tmp)) if swap else None
                        _, exe = build(project, "dev", dev_output=slots[0], live_dir=candidate)
                        live_dir = candidate
                        spec = json.loads(run(exe, "--capillary-describe", capture=True, env=live_environment(live_dir)))
                        if not no_web:
                            refresh(web, live, spec, config, plugin_build.installed(project, config))
                        stop(child)
                        child = subprocess.Popen([str(exe)], stdin=subprocess.PIPE,
                                                 env=dict(live_environment(live_dir) or os.environ, CAP_DEV_ROOT=str(live)))
                        slots.reverse()
                        active = native
                        sequence = 0
                        if not no_web:
                            shortcut = "Command" if SYSTEM == "macos" else "Control"
                            mode = "live" if swap else "restart"
                            print(f"Watching {'ui/ (Vite)' if vite else web.name + '/'} · Blood {mode} · "
                                  f"Inspector {shortcut}+Shift+I · capillary dev --profile")
                        print("Watching for edits. Quit the app or press Control-C to stop.", flush=True)
                    previous = current[1]
                    last_error = None
                except (Problem, OSError, ValueError, subprocess.CalledProcessError) as error:
                    if not child:
                        raise
                    if str(error) != last_error:
                        print(f"Rebuild failed. Keeping the running app. {error}", file=sys.stderr, flush=True)
                        last_error = str(error)
                        sequence += 1
                        send_update(child, live, sequence, error=last_error[:8192])
            return child.returncode
        finally:
            stop(child)


def build_local(project, args):
    signer = distribution.options(args, SYSTEM)
    return build(project, archive=True, signer=signer, release=args)


def install_ui(project, modules=False):
    name = "capillary-modules" if modules else "capillary-ui"
    base = ROOT / ("renderer" if modules else "ui")
    files = sum(MODULES.values(), ()) if modules else ("ui.css", "ui.js", "ui.d.ts")
    with locked(project):
        config = config_for(project)
        web = local(project, config.get("frontend", "web"))
        dest = web / name
        if not web.is_dir() or linked(dest) or dest.exists():
            raise Problem(f"Expected an existing frontend without a {name} directory.")
        with tempfile.TemporaryDirectory(dir=web) as tmp:
            source = Path(tmp) / name
            source.mkdir()
            for file in files:
                shutil.copyfile(base / file, source / file)
            source.rename(dest)
        print(f"Installed {name} in {dest}")


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ["server"]:
        return subprocess.call([sys.executable, str(ROOT / "server/main.py"), *argv[1:]])
    parser = argparse.ArgumentParser(prog="capillary", description=__doc__)
    parser.add_argument("--version", action="version", version=f"Capillary {VERSION}")
    commands = parser.add_subparsers(dest="command", required=True)
    doctor_parser = commands.add_parser("doctor", help="check build dependencies")
    doctor_parser.add_argument("--native", action="store_true", help="check the widget renderer without web tooling")
    release = commands.add_parser("release", help="sign, verify and optionally publish downloads")
    distribution.arguments(release)
    multibuild.arguments(release)
    publishing.arguments(release)
    commands.add_parser("server", help="serve the optional local release and telemetry dashboard")
    import ui_kit
    ui = commands.add_parser("ui", help="list or add components, or copy the Capillary UI core")
    ui_kit.arguments(ui, argv[1] if len(argv) > 1 and argv[0] == "ui" else None)
    modules = commands.add_parser("modules", help="copy grid, restoration, routing, services and Cloud modules")
    modules.add_argument("project", type=Path, nargs="?", default=Path.cwd())
    import installers, migrate, network, servicekit, sdk, plugin_author, plugin_install, deploy, security
    deploy.register(commands)
    for module in (multibuild, publishing, typescript, diagnostics, plugins, plugin_author, plugin_install,
                   database, registry, installers, migrate, network, servicekit, sdk, security):
        module.commands(commands)
    studio = commands.add_parser("studio", help="open Capillary Studio")
    studio.add_argument("project", type=Path, nargs="?")
    studio.add_argument("--smoke", action="store_true")
    studio.add_argument("--minimum", action="store_true")
    studio.add_argument("--snapshot", type=Path)
    studio.add_argument("--appearance", choices=("light", "dark"))
    bump = commands.add_parser("version", help="bump the project version")
    bump.add_argument("part", choices=("major", "minor", "patch"))
    notes = commands.add_parser("notes", help="write Markdown release notes to stdout")
    notes.add_argument("--from", dest="since", help="previous Git tag or commit")
    for sub in (bump, notes):
        sub.add_argument("project", type=Path, nargs="?", default=Path.cwd())
    setup = commands.add_parser("updates", help="configure an HTTPS update directory for signed releases")
    setup.add_argument("url", help="base URL for this app and channel")
    setup.add_argument("project", type=Path, nargs="?", default=Path.cwd())
    disk = commands.add_parser("dmg", help="create a macOS disk image from a finished .app")
    disk.add_argument("bundle", type=Path)
    disk.add_argument("-o", "--output", type=Path, help="output .dmg path (default beside the app)")
    disk.add_argument("--background", type=Path, help="1x PNG or TIFF setting the Finder window size")
    disk.add_argument("--sign", metavar="IDENTITY", help="sign the image with a Mac Keychain identity")
    disk.add_argument("--keychain", type=Path, help="macOS signing keychain path")
    disk.add_argument("--no-timestamp", action="store_true", help="skip timestamping for local tests")
    disk.add_argument("--notarize", metavar="PROFILE", help="submit the signed image to Apple (requires a stapled app)")
    disk.set_defaults(machine_store=False, timestamp_url=None)
    verify = commands.add_parser("verify-signature", help="check a signed Mac .app or Windows app folder")
    verify.add_argument("bundle", type=Path)
    create = commands.add_parser("create", help="scaffold an app with managed development defaults")
    scaffolds.arguments(create, TEMPLATES)
    new = commands.add_parser("new", help="scaffold an app with manual frontend builds")
    scaffolds.arguments(new, TEMPLATES)
    info = commands.add_parser("inspect", help="print declared windows, permissions, commands and menus")
    info.add_argument("project", type=Path, nargs="?", default=Path.cwd())
    info.add_argument("--json", action="store_true", help="print the validated Blood configuration as JSON")
    for cmd, help_text in (
        ("check", "type-check, lint and validate declarations"), ("test", "also run Blood tests"),
        ("build", "build a release app"), ("package", "archive a release app"),
        ("run", "build and launch the app once"), ("dev", "reload web edits and rebuild native changes"),
        ("smoke", "exercise a desktop app with isolated test state"),
    ):
        sub = commands.add_parser(cmd, help=help_text)
        sub.add_argument("project", type=Path, nargs="?", default=Path.cwd())
        if cmd in ("run", "dev", "smoke"):
            sub.add_argument("--log", "--input", type=Path, help="open a local file in Trace or Torrent")
        if cmd == "dev":
            sub.add_argument("--live", action=argparse.BooleanOptionalAction,
                             help="reload JSON-compatible Blood state in place on macOS and Linux")
            sub.add_argument("--no-vite", action="store_true", help="skip the managed Vite build")
            sub.add_argument("--no-install", action="store_true", help="require existing Blood, Node and npm dependencies")
            sub.add_argument("--profile", action="store_true", help="measure size and one smoke launch before development")
        if cmd in ("build", "package"):
            sub.add_argument("--profile", choices=tuple(PROFILES),
                             help="override the release optimization profile in capillary.json for this build")
            signing.arguments(sub, cmd == "package")
    sub.add_argument("--window", help="open and target the named window")
    sub.add_argument("--script", type=Path, help="JavaScript workload or native control steps in JSON")
    sub.add_argument("--snapshot", type=Path, help="save the webview to a PNG")
    sub.add_argument("--report", type=Path, help="save results as JSON")
    sub.add_argument("--appearance", choices=("light", "dark"))
    sub.add_argument("--minimum", action="store_true", help="use the minimum content size")
    sub.add_argument("--repeat", type=int, default=1)
    sub.add_argument("--timeout", type=int, default=30)
    args = parser.parse_args(argv)
    previous_log = os.environ.get("CAP_TRACE_LOG")
    try:
        for action in ("security_action", "ui_action", "deploy_action", "migrate_action", "network_action", "servicekit_action", "sdk_action", "installer_action", "registry_action", "database_action", "multi_action", "publish_action", "types_action", "diagnostics_action", "plugin_action"):
            if hasattr(args, action):
                return getattr(args, action)(args) or 0
        if args.command in ("ui", "modules"):
            install_ui(args.project.resolve(), args.command == "modules")
            return 0
        if args.command == "studio":
            return subprocess.call([sys.executable, str(ROOT / "studio/launch.py"), *argv[1:]])
        if args.command == "version":
            project = args.project.resolve()
            with locked(project):
                distribution.bump(project, config_for(project), args.part)
        elif args.command == "notes":
            distribution.notes(args.project.resolve(), config_for(args.project), args.since)
        elif args.command == "doctor":
            doctor(args.native)
        elif args.command == "updates":
            project = args.project.resolve()
            with locked(project):
                updates.configure(run, SYSTEM, project, config_for(project), args.url)
        elif args.command == "release":
            project = args.project.resolve()
            distribution.validate_release(args, config_for(project), SYSTEM)
            if args.publish:
                publishing.destination(args)
            receipts = multibuild.release(project, args, SYSTEM, build_local)
            if args.publish and receipts:
                publishing.publish(project, receipts, args)
        elif args.command == "dmg":
            if SYSTEM != "macos":
                raise Problem("Disk images require macOS.")
            import dmg
            output = args.output or args.bundle.with_suffix(".dmg")
            dmg.package(run, args.bundle, output, args.background, signing.options(args, SYSTEM))
            print(f"Verified and packaged {output.resolve()}")
        elif args.command == "verify-signature":
            signing.verify(run, SYSTEM, args.bundle.resolve())
            print("Signature verification passed.")
        elif args.command in ("new", "create"):
            scaffolds.prepare(args, TEMPLATES)
            scaffold(args)
        else:
            project = args.project.resolve()
            if getattr(args, "log", None):
                if not config_for(project).get("trace") or not args.log.is_file():
                    raise Problem("--log requires a Trace project and a regular file. Use --input with Trace or Torrent.")
                os.environ["CAP_TRACE_LOG"] = str(args.log.resolve())
            if args.command == "inspect":
                inspect(project, args.json)
            elif args.command in ("check", "test"):
                check(project, args.command == "test")
            elif args.command in ("build", "package"):
                build(project, profile=args.profile, archive=args.command == "package", signer=signing.options(args, SYSTEM))
            elif args.command == "run":
                _, exe = build(project)
                return subprocess.call([str(exe)], stderr=sys.stderr)
            elif args.command == "smoke":
                if args.repeat < 1 or args.timeout < 1:
                    raise Problem("--repeat and --timeout must be positive.")
                smoke(project, args)
            elif args.command == "dev":
                import onboarding
                verify_platform(native=config_for(project).get("renderer") == "native")
                onboarding.compiler(not args.no_install)
                return develop(project, args.live, vite=not args.no_vite, auto_install=not args.no_install,
                               profile=args.profile)
    except KeyboardInterrupt:
        return 130
    except (Problem, OSError, ValueError, subprocess.SubprocessError) as error:
        from guidance import guidance
        print(f"Capillary: {error}", file=sys.stderr)
        print(guidance(args.command, str(error)), file=sys.stderr)
        return 1
    finally:
        if getattr(args, "log", None):
            if previous_log is None:
                os.environ.pop("CAP_TRACE_LOG", None)
            else:
                os.environ["CAP_TRACE_LOG"] = previous_log
    return 0
