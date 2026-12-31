"""Build standalone installers in a private staging directory, separate from releases."""
import json
import os
from pathlib import Path
import platform
import re
import shutil
import struct
import sys
import tempfile

import cli
import distribution
import dmg
import signing

ASSETS = Path(__file__).resolve().parents[1] / "installers"
HOSTS = {"nsis": "windows", "deb": "linux", "appimage": "linux", "universal": "macos"}
LINUX = {"x86_64": ("amd64", 62), "aarch64": ("arm64", 183)}


def commands(commands):
    command = commands.add_parser("installer", help="build an offline desktop installer on its target OS")
    command.add_argument("project", type=Path, nargs="?", default=Path.cwd())
    command.add_argument("--format", choices=tuple(HOSTS), required=True)
    command.add_argument("--output-dir", type=Path, help="default .capillary/installers")
    command.add_argument("--runtime", type=Path, help="trusted local type 2 AppImage runtime")
    command.add_argument("--maintainer", help="Debian maintainer, e.g. 'Ada Example <ada@example.org>'")
    command.add_argument("--verify-intel", action="store_true", help="also run the Intel host through Rosetta")
    signing.arguments(command, package=False)
    command.set_defaults(installer_action=package)


def universal(bundle, project, config, stage, signer, verify_intel):
    # Blood 0.0.26 emits macos-x64 cdylib, but only arm64 staticlib.
    # Use the shared-library callback ABI on both slices of this one build.
    blood_opt, host_opt = cli.optimization(config)
    work = cli.stage_sources(project, stage, config)
    declared = cli.declarations(work)
    manifest = work / "bridge/package.blood"
    source = manifest.read_text(encoding="utf-8")
    if source.count("windows: Link") != 1:
        raise ValueError("Expected a shared bridge callback in bridge/package.blood.")
    manifest.write_text(source.replace("windows: Link", "macos: Link"), encoding="utf-8")
    lib = bundle / "Contents/Frameworks/libCapillary.dylib"
    lib.parent.mkdir()
    slices = []
    for arch, target in (("arm64", "macos-arm64"), ("x86_64", "macos-x64")):
        folder = work / arch
        folder.mkdir()
        path = folder / lib.name
        cli.run(cli.blood(), "build", "bridge", "--target", target, "--offline", "--emit", "cdylib",
                "--emit-header", "Capillary.h", "--opt", blood_opt, "-o", path, cwd=work)
        if cli.run("lipo", "-archs", path, capture=True).strip() != arch:
            raise ValueError(f"Blood produced an unexpected architecture for {target}.")
        slices.append(path)
    cli.run("lipo", "-create", *slices, "-output", lib)
    exe = cli.binary(bundle, config["name"])
    expected = json.loads(cli.run(exe, "--capillary-describe", capture=True))
    if config.get("renderer") == "native":
        cli.run("clang", host_opt, "-fobjc-arc", "-mmacosx-version-min=15", "-DCAP_SHARED_BRIDGE=1",
                "-DCAP_DEV=0", "-DCAP_TEST=0", "-I", cli.NATIVE, "-I", work, "-arch", "arm64", "-arch", "x86_64",
                cli.NATIVE / "runtime.c", cli.NATIVE / "plain/macos.m", lib, "-Wl,-dead_strip",
                "-Wl,-rpath,@executable_path/../Frameworks", "-framework", "AppKit", "-o", exe)
        cli.run("strip", "-x", exe)
    else:
        if "buffers" in config:
            import buffers
            buffers.install_host(config, declared, work)
        cli.compile_native(work, exe, "release", host_opt=host_opt, desktop=bool(config.get("desktop")),
                           services=bool(config.get("services")), hybrid=cli.hybrid(declared), shared_bridge=lib,
                           compute_flags=cli.compute.flags(config), buffers="buffers" in config,
                           scalars_enabled="scalarReads" in config)
    helpers = []
    for plugin, root in cli.plugin_build.installed(project, config):
        if "native" in plugin:
            helper = exe.parent / cli.plugin_build.helper_name(plugin)
            if not helper.is_file() or cli.linked(helper):
                raise ValueError(f"Missing staged helper {helper.name}.")
            cli.run("clang", "-std=c11", host_opt, "-mmacosx-version-min=15", "-arch", "arm64",
                    "-arch", "x86_64", root / plugin["native"]["macos"], "-o", helper)
            helpers.append(helper)
    for path in (lib, exe, *helpers):
        if set(cli.run("lipo", "-archs", path, capture=True).split()) != {"arm64", "x86_64"}:
            raise ValueError(f"Expected both Apple Silicon and Intel slices in {path.name}.")
    for path in (lib, *helpers, bundle):
        if signer:
            signing.sign_mac(cli.run, path, signer)
        else:
            cli.run("codesign", "--force", "--sign", "-", path)
    cli.run("codesign", "--verify", "--strict", "--deep", "--all-architectures", bundle)
    for arch in (["arm64", "x86_64"] if verify_intel else ["arm64"]):
        actual = json.loads(cli.run("arch", "-" + arch, exe, "--capillary-describe", capture=True))
        if actual != expected:
            raise ValueError(f"Universal app declarations differ on {arch}.")


def sign_executable(path, signer):
    signing.sign_windows(cli.run, [path], signer)
    cli.run(signing.signtool(), "verify", "/pa", "/all", *([] if signer.no_timestamp else ["/tw"]), path)
    if not signer.no_timestamp:
        signing.verify_windows_publisher(cli.run, [path], signer.identity)


def nsis(bundle, config, stage, output, signer):
    name = config["name"]
    if name.lower() == "uninstall":
        raise ValueError("Uninstall.exe is reserved for the uninstaller.")
    # The manifest has already passed cli.validate. Keep every source and output
    # name used in compiler directives fixed, including when the project path has spaces.
    payload = stage / "payload"
    bundle.rename(payload)
    (stage / "app.nsh").write_text(
        f'!define APPNAME "{name}"\n!define APPID "{config["id"]}"\n!define VERSION "{config["version"]}"\n',
        encoding="ascii")
    deletes, directories = [], []
    for path in sorted(payload.rglob("*"), reverse=True):
        relative = path.relative_to(payload).as_posix().replace("/", "\\")
        # Prevent preprocessor expansion and NSIS variable substitution.
        if any(c in relative for c in '$"\r\n*?'):
            raise ValueError(f"Unsupported NSIS filename: {relative}")
        if path.is_dir():
            directories.append(f'RMDir "$INSTDIR\\{relative}"')
        elif relative != name + ".exe":
            deletes.append(f'Delete "$INSTDIR\\{relative}"')
    (stage / "remove.nsh").write_text("\n".join([*deletes, "IfErrors failed", *directories]) + "\n",
                                       encoding="utf-8-sig")
    shutil.copyfile(ASSETS / "windows.nsi", stage / "setup.nsi")
    env = os.environ.copy()
    if signer:
        shutil.copyfile(ASSETS / "sign.cmd", stage / "sign.cmd")
        env.update(CAPILLARY_PYTHON=sys.executable, CAPILLARY_SIGN_HELPER=str(Path(__file__).resolve()),
                   CAPILLARY_SIGN_OPTIONS=json.dumps(vars(signer)))
    prefix = "/" if os.name == "nt" else "-"
    flags = [prefix + "V2", prefix + "NOCONFIG"] + ([prefix + "DSIGN"] if signer else [])
    cli.run("makensis", *flags, "setup.nsi", cwd=stage, env=env)
    setup = stage / "package.exe"
    if signer:
        sign_executable(setup, signer)
    setup.replace(output)


def linux_tree(bundle, config, root):
    app_id = config["id"]
    app = root / "usr/lib" / app_id
    app.parent.mkdir(parents=True)
    bundle.rename(app)
    launcher = root / "usr/bin" / app_id
    launcher.parent.mkdir()
    launcher.symlink_to(Path("../lib") / app_id / config["name"])
    desktop = root / "usr/share/applications" / (app_id + ".desktop")
    desktop.parent.mkdir(parents=True)
    desktop.write_text(f'[Desktop Entry]\nType=Application\nName={config["name"]}\nExec={app_id}\n'
                       f'Icon={app_id}\nTerminal=false\nCategories=Utility;\n', encoding="utf-8")
    icon = app / "resources/App.png"
    if not icon.is_file():
        icon = ASSETS / "default.svg"
    size = "1024x1024" if icon.suffix == ".png" else "scalable"
    installed = root / "usr/share/icons/hicolor" / size / "apps" / (app_id + icon.suffix)
    installed.parent.mkdir(parents=True)
    shutil.copyfile(icon, installed)
    # A restrictive build umask must not prevent other users running the app.
    for entry in [root, *root.rglob("*")]:
        if not entry.is_symlink():
            entry.chmod(0o755 if entry.is_dir() or entry == app / config["name"] else 0o644)
    return launcher, desktop, installed


def deb(root, config, maintainer, output):
    control = root / "DEBIAN/control"
    control.parent.mkdir()
    control.parent.chmod(0o755)
    deps = ("libgtk-3-0t64 | libgtk-3-0 (>= 3.24), libstdc++6, libc6" if config.get("renderer") == "native"
            else "libwebkit2gtk-4.1-0 (>= 2.40), libgtk-3-0t64 | libgtk-3-0, libjson-glib-1.0-0, libc6")
    control.write_text(
        f'Package: {config["id"].lower()}\nVersion: {config["version"]}\nArchitecture: {LINUX[platform.machine()][0]}\n'
        f'Maintainer: {maintainer}\nSection: utils\nPriority: optional\n'
        f'Depends: {deps}\n'
        f'Description: {config["name"]} desktop application\n', encoding="utf-8")
    control.chmod(0o644)
    cli.run("dpkg-deb", "--root-owner-group", "--build", root, output)
    cli.run("dpkg-deb", "--extract", output, root.parent / "check")


def runtime_size(runtime):
    with runtime.open("rb") as stream:
        header = stream.read(64)
    if (len(header) != 64 or header[:7] != b"\x7fELF\x02\x01\x01" or header[8:11] != b"AI\x02"
            or int.from_bytes(header[18:20], "little") != LINUX[platform.machine()][1]):
        raise ValueError("Expected a type 2 AppImage runtime for this Linux architecture.")
    offset, = struct.unpack_from("<Q", header, 40)
    size, count = struct.unpack_from("<HH", header, 58)
    if size != 64 or not count or offset + size * count != runtime.stat().st_size:
        raise ValueError("Use a standalone AppImage runtime without a filesystem appended.")
    return offset + size * count


def appimage(root, entries, runtime, output):
    launcher, desktop, icon = entries
    (root / "AppRun").symlink_to(launcher.relative_to(root))
    (root / ".DirIcon").symlink_to(icon.relative_to(root))
    for path in (desktop, icon):
        (root / path.name).symlink_to(path.relative_to(root))
    offset = runtime_size(runtime)
    cli.run("mksquashfs", root, output, "-offset", offset, "-noappend", "-all-root", "-no-progress",
            "-quiet", "-comp", "gzip")
    # mksquashfs -noappend clears the reserved prefix.
    with runtime.open("rb") as src, output.open("r+b") as dest:
        shutil.copyfileobj(src, dest)
    cli.run("unsquashfs", "-quiet", "-no-progress", "-offset", offset, "-dest", root.parent / "check", output)
    output.chmod(0o755)


def validate(args, config):
    kind = args.format
    if HOSTS[kind] != cli.SYSTEM:
        raise ValueError(f"{kind} requires {HOSTS[kind]}.")
    if cli.SYSTEM == "linux" and platform.machine() not in LINUX:
        raise ValueError("Use Linux x86_64 or aarch64.")
    if args.verify_intel and kind != "universal":
        raise ValueError("--verify-intel requires --format universal.")
    if args.runtime and kind != "appimage":
        raise ValueError("--runtime requires --format appimage.")
    if args.maintainer is not None and kind != "deb":
        raise ValueError("--maintainer requires --format deb.")
    if kind == "deb" and not re.fullmatch(r"[^<>\x00-\x1f]+ <[^<>\s@]+@[^<>\s@]+>", args.maintainer or ""):
        raise ValueError("Provide --maintainer 'Your Name <you@example.org>' for Debian.")
    if kind == "appimage":
        if not args.runtime or not args.runtime.is_file():
            raise ValueError("Provide --runtime PATH to a trusted local type 2 AppImage runtime.")
        runtime_size(args.runtime)
    if kind == "universal":
        dmg.require_builder()
    tools = {"nsis": ["makensis"], "deb": ["dpkg-deb"], "appimage": ["mksquashfs", "unsquashfs"]}
    for tool in tools.get(kind, []):
        if not shutil.which(tool):
            raise ValueError(f"Install {tool} and add it to PATH before packaging.")
    base = f'{config["name"]}-{config["version"]}'
    if kind == "deb":
        return f'{config["id"].lower()}_{config["version"]}_{LINUX[platform.machine()][0]}.deb'
    suffix = {"nsis": "windows-x64-setup.exe", "universal": "macos-universal.dmg",
              "appimage": f"linux-{platform.machine()}.AppImage"}
    return base + "-" + suffix[kind]


def package(args):
    project = args.project.resolve()
    config = cli.config_for(project)
    signer = signing.options(args, cli.SYSTEM)
    filename = validate(args, config)
    target = args.output_dir or cli.local(project, ".capillary/installers")
    if cli.linked(target):
        raise ValueError("Refusing a linked output directory.")
    target = target.resolve()
    target.mkdir(parents=True, exist_ok=True)
    dest = target / filename
    distribution.check_output(dest)
    with tempfile.TemporaryDirectory(dir=target, prefix=".installer-") as tmp:
        stage = Path(tmp)
        output = stage / filename
        bundle, _ = cli.build(project, dev_output=stage / "build", signer=signer if args.format == "nsis" else None)
        if cli.config_for(project) != config:
            raise ValueError("Project changed during the build. Run the installer command again.")
        if args.format == "universal":
            universal(bundle, project, config, stage, signer, args.verify_intel)
            dmg.package(cli.run, bundle, output, None, signer)
        elif args.format == "nsis":
            nsis(bundle, config, stage, output, signer)
        else:
            root = stage / "AppDir"
            entries = linux_tree(bundle, config, root)
            if args.format == "deb":
                deb(root, config, args.maintainer, output)
            else:
                appimage(root, entries, args.runtime, output)
            for path in root.joinpath("usr").rglob("*"):
                extracted = stage / "check" / path.relative_to(root)
                if path.is_file() and distribution.digest(path) != distribution.digest(extracted):
                    raise ValueError(f"Incorrect installer payload: {path.name}")
        distribution.publish([(output, dest)])
    print(f"Packaged {dest}\nSHA-256 {distribution.digest(dest)}")


if __name__ == "__main__":
    # NSIS invokes this hook on its standalone uninstaller before embedding it.
    original = Path(sys.argv[1])
    with tempfile.TemporaryDirectory(dir=original.parent) as temp:
        exe = Path(temp) / "Uninstall.exe"
        shutil.copyfile(original, exe)
        sign_executable(exe, signing.Signing(**json.loads(os.environ["CAPILLARY_SIGN_OPTIONS"])))
        exe.replace(original)
