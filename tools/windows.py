"""Windows x64 build tools. The target app uses only native code."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import struct
import tempfile


def valid_component(name):
    # Win32 trims trailing spaces and dots, treats ':' as a stream separator,
    # and resolves device names even with a filename extension.
    return (not name.endswith((" ", ".")) and not re.search(r'[<>:"/\\|?*\x00-\x1f]', name)
            and not re.fullmatch(r"CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|(?:COM|LPT)[0-9¹²³]",
                                 name.partition(".")[0].rstrip(" "), re.IGNORECASE))


def runtime_version():
    import winreg

    clients = r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(root, clients, 0, winreg.KEY_READ | winreg.KEY_WOW64_32KEY) as key:
                version, _ = winreg.QueryValueEx(key, "pv")
                if version and version != "0.0.0.0":
                    return version
        except FileNotFoundError:
            pass
    return None


def install_icon(run, source, staging):
    # Windows PowerShell ships with System.Drawing. Pass the user's path as
    # data, never as PowerShell syntax. ICO accepts PNG frames up to 256px.
    sizes = (16, 24, 32, 48, 64, 128, 256)
    script = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$image = [Drawing.Image]::FromFile($env:CAP_ICON)
foreach ($size in $env:CAP_SIZES.Split(',')) {
    $frame = [Drawing.Bitmap]::new([int]$size, [int]$size)
    $g = [Drawing.Graphics]::FromImage($frame)
    $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($image, 0, 0, [int]$size, [int]$size)
    $g.Dispose()
    $frame.Save("$size.png", [Drawing.Imaging.ImageFormat]::Png)
    $frame.Dispose()
}
$image.Dispose()
"""
    run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script, cwd=staging,
        env=dict(os.environ, CAP_ICON=str(source), CAP_SIZES=",".join(map(str, sizes))))
    frames = [(staging / f"{size}.png").read_bytes() for size in sizes]
    with (staging / "App.ico").open("wb") as icon:
        icon.write(struct.pack("<HHH", 0, 1, len(sizes)))
        offset = 6 + 16 * len(sizes)
        for size, data in zip(sizes, frames):
            edge = size % 256
            icon.write(struct.pack("<BBBBHHII", edge, edge, 0, 0, 1, 32, len(data), offset))
            offset += len(data)
        icon.writelines(frames)
    (staging / "App.rc").write_text('101 ICON "App.ico"\n', encoding="ascii")
    run("rc.exe", "/nologo", "/fo", "App.res", "App.rc", cwd=staging)


def host_objects(run, native, work, cache, flags):
    """Share the unchanged C++ host between projects. Always relink each app."""
    host = native / "windows"
    sources = sorted(host.glob("*.cpp"))
    objects = [source.with_suffix(".obj").name for source in sources]
    flags = [*flags, "/std:c++17", "/EHsc"]
    if os.environ.get("CAPILLARY_NO_CACHE"):
        run("cl.exe", *flags, *sources, cwd=work)
        return [work / name for name in objects]
    key = hashlib.sha256()
    compiler = shutil.which("cl.exe")
    environment = [os.environ.get(name) for name in
                   ("VCToolsVersion", "WindowsSDKVersion", "INCLUDE", "CL", "_CL_")]
    key.update(repr((compiler, environment, [str(f) for f in flags if f != work])).encode())
    inputs = [work / "Capillary.h", native / "files.h", native / "runtime.h", Path(__file__),
              *native.glob("buffer*.h"), *native.glob("compute*.h"),
              *sources, *sorted(host.glob("*.hpp")), *sorted(host.glob("*.inl"))]
    for path in inputs:
        key.update(path.name.encode())
        key.update(hashlib.sha256(path.read_bytes()).digest())
    target = cache / key.hexdigest()
    if not target.exists():
        cache.mkdir(parents=True, exist_ok=True)
        run("cl.exe", *flags, *sources, cwd=work)
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            for name in objects:
                shutil.copyfile(work / name, Path(tmp) / name)
            try:
                Path(tmp).rename(target)
            except FileExistsError:
                if not target.is_dir():
                    raise
    return [target / name for name in objects]


def compile_host(run, native, work, exe, mode, *, host_opt, desktop=False, services=False, hybrid=False,
                 compute_flags=(), buffers=False, presence=False):
    from windows_deps import dependencies

    sdk, json_dir = dependencies()
    webview = sdk / "build/native"
    host = native / "windows"
    flags = ["/nologo", "/c", host_opt, "/MT", "/utf-8", "/DUNICODE", "/D_UNICODE", "/DNOMINMAX",
             "/D_CRT_SECURE_NO_WARNINGS", f"/DCAP_DEV={int(mode == 'dev')}",
             f"/DCAP_TEST={int(mode == 'smoke')}", "/I", native, "/I", work,
             "/I", webview / "include", "/I", json_dir]
    if presence:
        flags.append("/DCAP_PRESENCE=1")
    if hybrid:
        flags.append("/DCAP_HYBRID=1")
    if desktop:
        flags.append("/DCAP_DESKTOP=1")
    if services:
        flags.append("/DCAP_SERVICES=1")
    sources = ["runtime"]
    if compute_flags:
        flags.extend("/D" + flag[2:] for flag in compute_flags)
        sources.append("compute")
    if buffers:
        flags.append("/DCAP_BUFFERS=1")
        sources.append("buffer")
    objects = []
    for source in sources:
        obj = "cap-" + source + ".obj"
        run("cl.exe", *flags, "/std:c17", "/Fo" + obj, native / (source + ".c"), cwd=work)
        objects.append(obj)
    objects.extend(host_objects(run, native, work, sdk.parent / "objects", flags))
    icon = exe.parent.parent / "App.res"
    if icon.exists():
        objects.append(icon)
    libs = ("kernel32 user32 ole32 oleaut32 shell32 shlwapi version advapi32 bcrypt uuid comdlg32 "
            "comctl32 gdi32 dwmapi userenv ws2_32 ntdll runtimeobject").split()
    if presence:
        libs.append("windowsapp")
    run("lld-link.exe", "/MACHINE:X64", "/SUBSYSTEM:WINDOWS", "/ENTRY:mainCRTStartup",
        "/OPT:REF", "/OPT:ICF", "/MANIFEST:EMBED", f"/MANIFESTINPUT:{host / 'app.manifest'}",
        f"/OUT:{exe}", *objects, "Capillary.lib", webview / "x64/WebView2LoaderStatic.lib",
        *(lib + ".lib" for lib in libs), cwd=work)
    shutil.copyfile(work / "Capillary.dll", exe.parent / "Capillary.dll")
