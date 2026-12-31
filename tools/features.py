"""Validate opt-in host features and produce native registration metadata."""
import re
import windows


def object_fields(value, allowed, name):
    if not isinstance(value, dict) or value.keys() - allowed:
        raise ValueError(f"Expected {name} to be an object with keys from {sorted(allowed)}.")


def unique(values, pattern, name):
    if (not isinstance(values, list) or len(values) > 128
            or any(not isinstance(v, str) or not re.fullmatch(pattern, v) for v in values)
            or len(set(values)) != len(values)):
        raise ValueError(f"Invalid or repeated {name}.")


def label(value):
    return isinstance(value, str) and value.strip() and len(value) <= 128 and value.isprintable()


def flags(spec, names):
    if any(not isinstance(spec.get(k, False), bool) for k in names):
        raise ValueError(f"Expected boolean flags for {', '.join(sorted(names))}.")


def validate(config):
    services = config.get("services", {})
    object_fields(services, {"sqlite", "secure", "fs", "http", "process"}, "services")
    flags(services, {"sqlite", "secure", "fs"})
    hosts = services.get("http", [])
    unique(hosts, r"[a-z0-9.-]{1,253}", "HTTP host")
    for host in hosts:
        if any(not part or len(part) > 63 or part[0] == "-" or part[-1] == "-" for part in host.split(".")):
            raise ValueError("HTTP grants require exact lowercase host names.")
    helpers = services.get("process", [])
    unique(helpers, r"[A-Za-z0-9][A-Za-z0-9_.-]{0,100}", "helper")
    for helper in helpers:
        if not windows.valid_component(helper) or helper.lower().removesuffix(".exe") == config["name"].lower():
            raise ValueError(f"Invalid helper name: {helper}")
    desktop = config.get("desktop", {})
    toggles = {"singleInstance", "drop", "loginItem", "notifications", "notificationClicks", "powerEvents"}
    object_fields(desktop, toggles | {"documents", "schemes", "tray", "shortcuts", "contextMenu", "background"}, "desktop")
    flags(desktop, toggles)
    if desktop.get("notificationClicks") and not desktop.get("notifications"):
        raise ValueError("desktop.notificationClicks requires desktop.notifications.")
    if "background" in desktop:
        background = desktop["background"]
        object_fields(background, {"intervalSeconds"}, "desktop.background")
        interval = background.get("intervalSeconds")
        if type(interval) is not int or not 1 <= interval <= 86400:
            raise ValueError("desktop.background.intervalSeconds must be an integer from 1 to 86400.")
    unique(desktop.get("schemes", []), r"[a-z][a-z0-9+.-]{1,38}", "URL scheme")
    if {"http", "https", "file", "javascript", "data", "mailto", "capillary"} & set(desktop.get("schemes", [])):
        raise ValueError("Use an app-specific URL scheme.")
    for field in ("shortcuts", "documents"):
        if not isinstance(desktop.get(field, []), list):
            raise ValueError(f"desktop.{field} must be a list.")
    extensions = []
    for doc in desktop.get("documents", []):
        object_fields(doc, {"name", "type", "extension"}, "document")
        if not label(doc.get("name")) or ("type" in doc and
                (not isinstance(doc["type"], str) or not re.fullmatch(r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", doc["type"]))):
            raise ValueError("Use a document name and optional reverse DNS type identifier.")
        extensions.append(doc.get("extension"))
    unique(extensions, r"[a-z0-9][a-z0-9-]{0,30}", "document extension")
    menu = r"[A-Za-z][A-Za-z0-9_.-]{0,63}"
    unique(desktop.get("contextMenu", []), menu, "context menu action")
    if "tray" in desktop:
        tray = desktop["tray"]
        object_fields(tray, {"title", "items"}, "tray")
        if not label(tray.get("title")) or not tray.get("items"):
            raise ValueError("Tray needs a title and menu items.")
        unique(tray["items"], menu, "tray action")
    keys = []
    for shortcut in desktop.get("shortcuts", []):
        object_fields(shortcut, {"menu", "key", "shift", "background"}, "shortcut")
        flags(shortcut, {"shift", "background"})
        unique([shortcut.get("menu")], menu, "shortcut menu ID")
        unique([shortcut.get("key")], "[a-z]", "shortcut key")
        keys.append(("+" if shortcut.get("shift") else "") + shortcut["key"])
    unique(keys, r"\+?[a-z]", "global shortcut")


def check_declarations(config, declarations):
    spec = config.get("desktop", {})
    ids = set(spec.get("contextMenu", [])) | set(spec.get("tray", {}).get("items", []))
    ids.update(item["menu"] for item in spec.get("shortcuts", []))
    missing = ids - {item["id"] for item in declarations.get("menu", [])}
    if missing:
        raise ValueError("Undeclared desktop menu actions: " + ", ".join(sorted(missing)))


def mac_registration(config):
    spec = config.get("desktop", {})
    result = {}
    if spec.get("singleInstance"):
        result["LSMultipleInstancesProhibited"] = True
    if spec.get("schemes"):
        result["CFBundleURLTypes"] = [{"CFBundleURLName": config["id"], "CFBundleURLSchemes": spec["schemes"]}]
    for doc in spec.get("documents", []):
        ext = doc["extension"]
        uti = doc.get("type", config["id"] + "." + ext)
        result.setdefault("CFBundleDocumentTypes", []).append({
            "CFBundleTypeName": doc["name"], "CFBundleTypeRole": "Editor",
            "LSHandlerRank": "Alternate" if "type" in doc else "Owner", "LSItemContentTypes": [uti]})
        if "type" not in doc:
            result.setdefault("UTExportedTypeDeclarations", []).append({
                "UTTypeIdentifier": uti, "UTTypeDescription": doc["name"], "UTTypeConformsTo": ["public.data"],
                "UTTypeTagSpecification": {"public.filename-extension": [ext]}})
    return result
