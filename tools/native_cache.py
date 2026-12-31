"""Share Clang translation units between builds, never linked apps or signatures."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import platform
import shlex
import shutil
import sys
import tempfile
import zipfile


def directory():
    base = (Path.home() / "Library/Caches" if sys.platform == "darwin"
            else Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache"))
    root = base / "Capillary/objects-v1"
    try:
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        info = root.lstat()
        if root.is_absolute() and not root.is_symlink() and info.st_uid == os.getuid() and not info.st_mode & 0o077:
            return root
    except OSError:
        pass
    return None


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def stamp(path):
    info = os.stat(path)
    return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns]


def objects(run, work, inputs, flags):
    root = directory()
    if not root:
        return None
    compiler = shutil.which("clang")
    environment = {key: os.environ.get(key) for key in (
        "SDKROOT", "DEVELOPER_DIR", "MACOSX_DEPLOYMENT_TARGET", "CPATH", "C_INCLUDE_PATH",
        "OBJC_INCLUDE_PATH", "CCC_OVERRIDE_OPTIONS", "ARCHFLAGS", "SOURCE_DATE_EPOCH")}
    header = work / "Capillary.h"
    common = repr((compiler, run(compiler, "--version", capture=True), platform.machine(), environment,
                   [str(f) for f in flags if f != work], digest(header), digest(Path(__file__)))).encode()
    # Check SDK headers once per build even when all translation units use AppKit.
    stamps = {}

    def dependencies(paths):
        for path in paths:
            if path not in stamps:
                stamps[path] = stamp(path)
        return {path: stamps[path] for path in paths}

    def compile_one(source):
        key = hashlib.sha256(common + str(source).encode() + digest(source).encode()).hexdigest()
        obj, manifest = root / (key + ".o"), root / (key + ".json")
        try:
            info = json.loads(manifest.read_bytes())
            if (info["sha256"] == digest(obj) and info["includes"] == dependencies(info["includes"])):
                return obj
        except (OSError, ValueError, TypeError, KeyError):
            pass
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            output, deps = Path(tmp) / "host.o", Path(tmp) / "host.d"
            run(compiler, *flags, "-c", source, "-MD", "-MF", deps, "-MT", "host", "-o", output)
            # Clang escapes Makefile spaces and wraps long dependency lists.
            raw = deps.read_text().replace("\\\n", " ").replace("$$", "$")
            lexer = shlex.shlex(raw, posix=True)
            lexer.whitespace_split = True
            lexer.quotes = lexer.commenters = ""
            paths = [p for p in list(lexer)[1:] if p not in (str(header), str(source))]
            info = {"includes": dependencies(paths), "sha256": digest(output)}
            deps.write_text(json.dumps(info))
            output.replace(obj)
            deps.replace(manifest)
        return obj

    with ThreadPoolExecutor(max_workers=min(6, os.cpu_count() or 1)) as pool:
        return list(pool.map(compile_one, inputs))


def bridge_key(work, compiler, options):
    """Cache pure Blood builds only, using the pinned distribution identity."""
    executable = Path(compiler).resolve()
    distribution = executable.parent / ".archive-sha256"
    if not distribution.is_file() or os.environ.get("CAPILLARY_NO_CACHE"):
        return None
    environment = sorted((k, v) for k, v in os.environ.items() if k.startswith("BLOOD_"))
    inputs = [str(work), str(executable), stamp(executable), digest(distribution),
              platform.machine(), platform.release(), options, environment]
    for path in sorted(work.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(work)
        data = path.read_bytes()
        if relative.parts[0] != "bridge" and (path.suffix != ".blood" or b"Ffi" in data or b"@embed" in data):
            return None
        inputs.append([str(relative), hashlib.sha256(data).hexdigest()])
    return hashlib.sha256(repr(inputs).encode()).hexdigest().encode()


def build_bridge(run, work, compiler, options, inspect):
    """Keep one static archive per project. The linked host still validates the declarations."""
    key = bridge_key(work, compiler, options)
    root = directory() if key else None
    if not root:
        run(compiler, *options, cwd=work)
        return inspect(work)
    cache = root / ("bridge-" + hashlib.sha256(os.fsencode(work)).hexdigest())
    files = ("Capillary.h", "libCapillary.a")
    try:
        with zipfile.ZipFile(cache) as bundle:
            if bundle.comment == key:
                declared = json.loads(bundle.read("app.json"))
                header, library = (bundle.read(name) for name in files)
                (work / files[0]).write_bytes(header)
                (work / files[1]).write_bytes(library)
                return declared
    except (OSError, KeyError, ValueError, zipfile.BadZipFile):
        pass
    run(compiler, *options, cwd=work)
    declared = inspect(work)
    try:
        with tempfile.TemporaryDirectory(dir=root) as temp:
            file = Path(temp) / "bridge"
            with zipfile.ZipFile(file, "w") as bundle:
                bundle.comment = key
                bundle.writestr("app.json", json.dumps(declared))
                for name in files:
                    bundle.write(work / name, name)
            file.replace(cache)
    except OSError:
        pass  # An unwritable cache must not invalidate a successful build.
    return declared
