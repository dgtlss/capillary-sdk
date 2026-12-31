"""Build private, immutable bridge generations for dev --live."""
import secrets
import shutil
import subprocess

import cli


def replace_once(path, before, after):
    source = path.read_text(encoding="utf-8")
    if source.count(before) != 1:
        raise ValueError(f"Unexpected bridge layout in {path.name}. Restart dev with a matching SDK.")
    path.write_text(source.replace(before, after), encoding="utf-8")


def publish(work, live_dir):
    # Only touch staged sources. Static and packaged bridges have no snapshot API.
    bridge = work / "bridge"
    replace_once(bridge / "package.blood", "windows: Link", f"{cli.SYSTEM}: Link")
    abi = bridge / "abi.blood"
    replace_once(abi, "priv struct Session", "@derive(std.Json)\npriv struct Session")
    with abi.open("a", encoding="utf-8") as source:
        source.write((cli.NATIVE / "live_blood.blood").read_text(encoding="utf-8"))

    library = work / ("live.dylib" if cli.SYSTEM == "macos" else "live.so")
    try:
        offline = ["--offline"] if (work / "plugin0").is_dir() else []
        cli.run(cli.blood(), "build", "bridge", *offline, "--emit", "cdylib", "--emit-header",
                "Capillary.h", "--opt", "1", "-o", library, cwd=work)
    except subprocess.CalledProcessError as error:
        raise ValueError("Live Blood build failed. Check the compiler output and make sure "
                         "app.State implements std.Json, or use capillary dev --no-live.") from error

    # Bind every generation to the C declarations used to compile this host.
    header = (work / "Capillary.h").read_bytes()
    initial = live_dir / "Capillary.h"
    current = live_dir / "current"
    if current.exists():
        if initial.read_bytes() != header:
            raise ValueError("Blood bridge ABI changed. Restart dev to rebuild the native host.")
    else:
        initial.write_bytes(header)

    generation = secrets.token_hex(8)
    path = live_dir / (generation + library.suffix)
    with library.open("rb") as source, path.open("xb") as destination:
        shutil.copyfileobj(source, destination)
    marker = live_dir / "current.tmp"
    marker.write_bytes(generation.encode("ascii"))
    marker.replace(current)


def rebuild(project, config, live_dir):
    with cli.locked(project) as output:
        publish(cli.stage_sources(project, output, config), live_dir)
