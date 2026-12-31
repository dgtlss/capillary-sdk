"""Run the shared Blood and C tests with the x64 Windows toolchain."""
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def run(*args):
    print("+", *args, flush=True)
    subprocess.run(args, check=True, cwd=ROOT)


def main():
    (ROOT / "build").mkdir(exist_ok=True)
    for command in ["check", "lint", "test"]:
        run("blood", command)
    run("blood", "build", "bridge", "--emit", "cdylib", "--opt", "s", "--emit-header",
        "build/Capillary.h", "-o", "build/Capillary.dll")
    run("cl", "/nologo", "/O1", "/std:c17", "/utf-8", "/Ibuild", "/Inative", "/c",
        "native/runtime.c", "/Fobuild/adapter.obj")
    run("cl", "/nologo", "/O1", "/std:c17", "/utf-8", "/Ibuild", "/Inative", "/Fobuild\\",
        "tests/runtime.c", "build/adapter.obj", "build/Capillary.lib", "/Febuild/runtime-test.exe",
        "advapi32.lib", "bcrypt.lib", "userenv.lib", "ws2_32.lib", "shell32.lib", "ntdll.lib", "ole32.lib")
    run(ROOT / "build/runtime-test.exe")
    run("cl", "/nologo", "/std:c++17", "/utf-8", "/EHsc", "/DUNICODE", "/D_UNICODE",
        "/DNOMINMAX", "/Fobuild\\", "native/windows/files.cpp", "tests/windows_files.cpp",
        "/Febuild/files-test.exe", "advapi32.lib", "bcrypt.lib", "ntdll.lib")
    run(ROOT / "build/files-test.exe")
    from windows_deps import dependencies
    _, json_dir = dependencies()
    run("cl", "/nologo", "/std:c++17", "/utf-8", "/EHsc", "/DUNICODE", "/D_UNICODE",
        "/DNOMINMAX", "/DCAP_TEST=1", "/DCAP_SERVICES=1", "/Ibuild", f"/I{json_dir}",
        "/Fobuild\\", "native/windows/files.cpp", "tests/services-windows.cpp", "/Febuild/services-test.exe")
    run(ROOT / "build/services-test.exe")
    run("cl", "/nologo", "/std:c++17", "/utf-8", "/EHsc", "/DUNICODE", "/D_UNICODE",
        "/DNOMINMAX", "/DCAP_TEST=1", "/DCAP_HYBRID=1", "/Ibuild", f"/I{json_dir}",
        "/Fobuild\\", "native/windows/files.cpp", "tests/windows_hybrid.cpp", "/Febuild/hybrid-test.exe",
        "user32.lib", "gdi32.lib", "comctl32.lib", "dwmapi.lib")
    run(ROOT / "build/hybrid-test.exe")


if __name__ == "__main__":
    main()
