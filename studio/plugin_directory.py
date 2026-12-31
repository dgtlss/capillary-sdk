"""Bounded Studio projections and native review inside the SDK installer transaction."""
from argparse import Namespace
from contextlib import redirect_stdout
from http.client import HTTPException
import json
import os
import subprocess
import textwrap

import cli
import plugin_install
import plugin_registry
import plugin_spec


def metadata(item):
    row = {key: item[key] for key in (
        "name", "version", "title", "description", "category", "license", "repository",
        "platforms", "sdk", "permissions", "dependencies", "sha256"
    )}
    row["types"] = [label for key, label in (
        ("renderer", "Renderer"), ("blood", "Blood"), ("native", "Native")
    ) if item.get(key)]
    row["commands"] = [f'{item["blood"]}.{key}' for key in item.get("commands", {})]
    row["sdkCompatible"] = plugin_spec.matches(cli.VERSION, item["sdk"])
    return row


def snapshot(live=False):
    # Never send files, README content or arbitrary extra fields to the renderer.
    try:
        catalog = plugin_registry.catalog("live") if live else plugin_registry.catalog()
        warnings = {}
        for item in catalog["advisories"]:
            warnings.setdefault((item["name"], item["version"]), []).append(item["message"])

        latest = {}
        for item in catalog["plugins"]:
            if item.get("retired"):
                continue
            name = plugin_spec.name(item["name"])
            if name in latest and plugin_spec.version(latest[name]["version"]) >= plugin_spec.version(item["version"]):
                continue
            row = dict(metadata(item), size=item["size"], verified=item["verified"],
                       advisories=warnings.get((name, item["version"]), []))
            if live and item.get("publisher"):
                row["publisher"] = item["publisher"]["login"]
            latest[name] = row

        rows = sorted(latest.values(), key=lambda row: row["title"].casefold())
        if len(json.dumps(rows)) > 256 * 1024:
            raise ValueError("Plugin metadata exceeds Studio's session budget.")
        return rows
    except (OSError, HTTPException, ValueError, TypeError, KeyError, RecursionError, cli.Problem, subprocess.SubprocessError):
        return None


def inventory(root, config, verify=False):
    """Opening a project reads lock metadata only. Source validation is opt-in."""
    try:
        if verify:
            roots, records = plugin_install._verified(root, config)
            plugin_install._check_inventory(root, records)
        else:
            roots, records, _ = plugin_install._read_lock(root)
            if roots != config.get("plugins", {}):
                return dict(error="Missing or stale capillary.lock. Review your requirements and run capillary install.")
        rows = [dict(metadata(item), requirement=roots.get(name)) for name, item in sorted(records.items())]
        if len(json.dumps(rows)) > 128 * 1024:
            return dict(error="Plugin metadata exceeds 128 KiB. Use capillary plugins in the project folder.")
        return dict(items=rows, verified=verify)
    except (cli.Problem, OSError, ValueError, TypeError, KeyError, RecursionError):
        return dict(error="Check capillary.lock and managed sources with capillary audit --strict in the project folder.")


class Cancelled(Exception):
    pass


def confirm_plan(lines, dialog):
    # Long transitive plans must fit native dialogs without hiding grants.
    pages = [""]
    for line in lines:
        for part in textwrap.wrap(line, 850, replace_whitespace=False, break_on_hyphens=False) or [""]:
            if len(pages[-1]) + len(part) > 850:
                pages.append("")
            pages[-1] += part + "\n"
    for number, page in enumerate(pages, 1):
        title = f"Review {number} of {len(pages)}\n" if len(pages) > 1 else ""
        if number > 1:
            title += lines[0] + "\n"
        if dialog(title + page.rstrip()) != "yes":
            raise Cancelled()


def install(root, config, selected, live, dialog):
    """Only the launcher chooses the project, exact release and catalog."""
    name = selected["name"]
    version = selected["version"]
    target = f"{name}@{version}"
    if (root.resolve() != root or cli.config_for(root) != config or not selected["sdkCompatible"]
            or cli.SYSTEM not in selected["platforms"]):
        raise ValueError("The project changed or this plugin is incompatible. Refresh and check the platform and SDK.")

    def review(project, current, roots, old, records, present, catalog):
        index = {(item["name"], item["version"]): item for item in catalog["plugins"]}
        release = index.get((name, version))
        if (root != project or config != current or roots.get(name) != version or not release
                or release.get("retired") or release["sha256"] != selected["sha256"]
                or records[name]["sha256"] != selected["sha256"]):
            raise ValueError("Project or catalog changed. Refresh before installing.")
        if not str(root).isprintable() or not config["name"].isprintable():
            raise ValueError("The project name or path cannot be displayed safely in the confirmation.")
        lines = [f"Pin {target} in {config['name']}", str(root),
                 "Signed live catalog" if live else "Bundled catalog"]
        relevant = set(plugin_install._order({name: version}, records))
        for key in sorted(records, key=lambda k: (k != name, k)):
            item = records[key]
            before = old.get(key)
            if key not in relevant and key in present and before == item:
                continue
            entry = index.get((key, item["version"]))
            if entry and entry.get("retired"):
                raise ValueError("A dependency was retired. Review the catalog before installing.")
            publisher = "verified" if entry and entry["verified"] and entry["sha256"] == item["sha256"] else "unverified"
            action = "Install" if not before else "Update from " + before["version"] if before != item else (
                "Keep" if key in present else "Restore")
            row = metadata(item)
            code = " + ".join(row["types"])
            lines.extend([f"\n{action} {key}@{item['version']} · {code} · {publisher} publisher",
                          f"{item['repository']} · {item['license']}",
                          f"SHA-256 · {item['sha256']}",
                          "Permissions · " + (", ".join(item["permissions"]) or "None declared"),
                          "Dependencies · " + (", ".join(f"{k} {v}" for k, v in item["dependencies"].items()) or "None")])
            if item.get("commands"):
                lines.append("Commands · " + ", ".join(row["commands"]))
            for warning in catalog["advisories"]:
                if warning["name"] == key and plugin_spec.matches(item["version"], warning["version"]):
                    lines.append("Advisory · " + warning["message"])
        for key in sorted(old.keys() - records.keys()):
            lines.append(f"Remove {key}@{old[key]['version']}")
        lines.append("\nTrust these sources and dependencies? Code can run with your app’s access. "
                     "Updates capillary.json, capillary.lock and managed sources. No services or grants change.")
        confirm_plan(lines, dialog)
        if root.resolve() != root:
            raise ValueError("Project changed during review.")

    args = Namespace(target=target, project=root, registry="live" if live else None, sha256=None,
                     trust=False, dry_run=False, locked=False, review=review)
    # The CLI owns locking, resolution, integrity checks, staging and rollback.
    # Keep its human-readable plan out of the renderer and the terminal.
    try:
        with open(os.devnull, "w", encoding="utf-8") as sink, redirect_stdout(sink):
            plugin_install.install(args)
    except Cancelled:
        return False
    except HTTPException:
        raise ValueError("The registry connection failed.") from None
    return True
