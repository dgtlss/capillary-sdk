"""Run reviewed suites locally for SDK plugins and on trusted main pushes for all publishers."""
import os
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import plugin_registry
import plugin_scan
import plugin_spec


def trusted_push():
    return (os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("GITHUB_REPOSITORY") == plugin_scan.SDK
            and os.environ.get("GITHUB_EVENT_NAME") == "push"
            and os.environ.get("GITHUB_REF") == "refs/heads/main")


def toolchain_environment():
    # Keep the host toolchain, including vcvars64, without passing Actions credentials or command files.
    allowed = {
        "PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "BLOOD", "BLOOD_CPU", "SDKROOT",
        "DEVELOPER_DIR", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE", "LOCALAPPDATA",
        "APPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "INCLUDE", "LIB", "LIBPATH",
        "VSCMD_ARG_TGT_ARCH", "VCTOOLSINSTALLDIR", "WINDOWSSDKDIR", "WINDOWSSDKVERSION", "PYTHONUTF8",
    }
    return {key: value for key, value in os.environ.items() if key.upper() in allowed}


def main():
    community = trusted_push()
    if os.environ.get("GITHUB_ACTIONS") and not community:
        print("Skipping plugin execution outside the SDK main push.")
        return
    if community and (os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")):
        raise SystemExit("Remove GitHub tokens from the plugin test step.")
    catalog = plugin_scan.reviewed_catalog()
    errors = plugin_scan.check_catalog(catalog)["errors"]
    if errors:
        raise SystemExit("\n".join(errors))
    passed = 0
    with patch.dict(os.environ, toolchain_environment(), clear=True):
        for package in catalog["plugins"]:
            if package.get("retired") or cli.SYSTEM not in package["platforms"]:
                continue
            if not community and not package["verified"]:
                continue
            path = plugin_registry.ROOT / "community" / package["name"][1:] / package["version"]
            if plugin_spec.digest(plugin_spec.read(path)) != package["sha256"]:
                raise SystemExit(f"Changed source for {plugin_scan.ref(package)}.")
            if cli.main(["plugin", "test", str(path)]):
                raise SystemExit(f"Failed {plugin_scan.ref(package)}.")
            passed += 1
    if not passed:
        raise SystemExit("No plugin suites tested.")
    print(f"Passed {passed} reviewed plugin suites on {cli.SYSTEM}.")


if __name__ == "__main__":
    main()
