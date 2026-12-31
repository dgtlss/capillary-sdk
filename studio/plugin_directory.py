"""Read-only display data from the SDK's bundled registry."""
import json

import cli
import plugin_registry
import plugin_spec


def snapshot():
    # The resolver validates the bundled catalog. Never send files, README content
    # or arbitrary extra fields to the renderer, including in error messages.
    try:
        catalog = plugin_registry.catalog()
        warnings = {}
        for item in catalog["advisories"]:
            warnings.setdefault((item["name"], item["version"]), []).append(item["message"])

        latest = {}
        for item in catalog["plugins"]:
            name = plugin_spec.name(item["name"])
            if name in latest and plugin_spec.version(latest[name]["version"]) >= plugin_spec.version(item["version"]):
                continue
            row = {key: item[key] for key in (
                "name", "version", "title", "description", "category", "license", "repository",
                "platforms", "sdk", "permissions", "dependencies", "size", "sha256", "verified"
            )}
            row["types"] = [label for key, label in (
                ("renderer", "Renderer"), ("blood", "Blood"), ("native", "Native")
            ) if item.get(key)]
            row["commands"] = [f'{item["blood"]}.{key}' for key in item.get("commands", {})]
            row["advisories"] = warnings.get((name, item["version"]), [])
            row["sdkCompatible"] = plugin_spec.matches(cli.VERSION, item["sdk"])
            latest[name] = row

        rows = sorted(latest.values(), key=lambda row: row["title"].casefold())
        if len(json.dumps(rows)) > 256 * 1024:
            raise ValueError("Plugin metadata exceeds Studio's session budget.")
        return rows
    except (OSError, ValueError, TypeError, KeyError, RecursionError, cli.Problem):
        return None
