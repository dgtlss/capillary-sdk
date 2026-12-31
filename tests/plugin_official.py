"""Run reviewed first-party tests. Only execute from a trusted SDK checkout."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import plugin_registry


def main():
    passed = 0
    for package in plugin_registry.catalog()["plugins"]:
        if not package["verified"] or cli.SYSTEM not in package["platforms"]:
            continue
        path = plugin_registry.ROOT / "community" / package["name"][1:] / package["version"]
        if cli.main(["plugin", "test", str(path)]):
            raise SystemExit(f"Failed {package['name']}.")
        passed += 1
    if not passed:
        raise SystemExit("No official plugins tested.")
    print(f"Passed {passed} official plugin suites on {cli.SYSTEM}.")


if __name__ == "__main__":
    main()
