"""Offline CycloneDX inventory of Capillary inputs. Never run package managers."""
import re
from urllib.parse import quote

import cli
import plugin_install
import plugin_spec


def _npm(project):
    lock = cli.local(project, "package-lock.json")
    if not lock.exists():
        return
    if not lock.is_file() or lock.stat().st_size > 32 * 1024 * 1024:
        raise ValueError("Expected a regular npm lockfile up to 32 MiB.")
    data = plugin_spec.parse(lock.read_text(encoding="utf-8"))
    if (not isinstance(data, dict) or data.get("lockfileVersion") not in (2, 3)
            or not isinstance(data.get("packages"), dict)):
        raise ValueError("Expected package-lock.json format 2 or 3.")
    for path, item in sorted(data["packages"].items()):
        if not path:
            continue
        if not isinstance(item, dict):
            raise ValueError("Malformed npm package record.")
        if item.get("link"):
            continue  # The workspace target has its own record.
        name = item.get("name", path.split("node_modules/")[-1])
        version = item.get("version")
        if (not isinstance(name, str) or not re.fullmatch(r"(@[\w.-]+/)?[\w.-]+", name, re.ASCII)
                or not isinstance(version, str) or not re.fullmatch(r"[\w.+-]{1,256}", version, re.ASCII)):
            raise ValueError("An npm package has no portable name or version. Review package-lock.json.")
        yield {"type": "library", "name": name, "version": version,
               "purl": f"pkg:npm/{quote(name)}@{quote(version)}",
               "scope": "excluded" if item.get("dev") else "required"}


def inventory(project):
    """List source dependencies, without claiming knowledge of the final bundle."""
    config = cli.config_for(project)
    roots, plugins = plugin_install._verified(project, config)
    plugin_install._check_inventory(project, plugins)
    app = {"type": "application", "name": config["name"], "version": config["version"],
           "bom-ref": "app:" + config["id"]}
    sdk = {"type": "framework", "name": "capillary-sdk", "version": cli.VERSION,
           "bom-ref": "capillary-sdk", "licenses": [{"license": {"id": "MIT"}}]}
    components = [sdk]
    dependencies = [{"ref": app["bom-ref"], "dependsOn": ["capillary-sdk", *sorted(roots)]}]
    for name, record in sorted(plugins.items()):
        components.append({"type": "library", "name": name, "version": record["version"],
                           "bom-ref": name, "licenses": [{"license": {"name": record["license"]}}],
                           "hashes": [{"alg": "SHA-256", "content": record["sha256"]}]})
        dependencies.append({"ref": name, "dependsOn": sorted(record["dependencies"])})
    # The same package can be installed at multiple depths. If any copy ships
    # in production, do not mark the package as development-only.
    npm = {}
    for item in _npm(project):
        if item["purl"] not in npm or item["scope"] == "required":
            npm[item["purl"]] = item
    components.extend(npm[key] for key in sorted(npm))
    return {"bomFormat": "CycloneDX", "specVersion": "1.6", "version": 1,
            "metadata": {"component": app, "properties": [
                {"name": "capillary:scope", "value": "SDK, locked plugin graph and npm package-lock inventory"},
                {"name": "capillary:bloodToolchain", "value": cli.BLOOD_VERSION}]},
            "components": components, "dependencies": dependencies}
