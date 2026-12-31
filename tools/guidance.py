"""Attach a recovery step and a stable reference to a CLI error."""

GUIDES = {
    "warden": ("warden", "Check the audit profile and Warden input files."),
    "owasp": ("advisor", "Check the assessment profile, review ID and evidence."),
    "sbom": ("security", "Review the project manifest, locked sources and package-lock.json."),
    "plugin": ("plugin-authoring", "Check the source folder and run capillary plugin check."),
    **{key: ("plugin-manager", "Review the plugin requirements and capillary.lock.")
       for key in ("search", "install", "update", "audit", "outdated")},
    "doctor": ("installation", "Check the platform requirements and the Blood version on PATH."),
    "create": ("cli", "Try capillary create my-app or use --interactive for starter choices."),
    "dev": ("hot", "Fix the reported file and save again. For setup problems run capillary doctor."),
    "new": ("ecosystem", "Run capillary new --help to check templates and options."),
    "migrate": ("migrate", "Review the migration report before changing the destination project."),
    "registry": ("registry", "Run capillary registry list to confirm the name and version."),
    "release": ("publishing", "Check the target platform, signing configuration and destination."),
    "package": ("signing", "Try capillary build in the project to isolate packaging errors."),
    "smoke": ("developer-tools", "Check the test script and try capillary run in a desktop session."),
    "types": ("developer-tools", "Run capillary inspect to check the declared commands and events."),
    "sdk": ("sdk", "Check the archive version and SHA-256 against the release."),
    "studio": ("studio", "Run capillary doctor and check the project folder."),
}


def guidance(command, message):
    if command == "dev" and "capillary.dev.json" in message:
        guide, hint = "cli", 'Use boolean settings, for example {"live": true, "vite": false}.'
    elif command == "dev" and ("SHA-256" in message or "Could not download" in message):
        guide, hint = "installation", "Check the release and your connection. Use --no-install with preinstalled tools."
    elif "capillary.json" in message:
        guide, hint = "cli", "Check the project directory and the JSON settings in capillary.json."
    elif any(package in message for package in ("libgtk-3-dev", "nlohmann-json3-dev")):
        guide, hint = "plain", "After installing the native dependencies, run capillary doctor --native."
    elif command == "dev" and any(word in message for word in ("Vite", "npm", "Node.js", "package-lock")):
        guide, hint = "frontends", "Check the locked dependencies. To serve existing web/ files, use capillary dev --no-vite."
    elif command == "dev" and ("Live Blood" in message or "std.Json" in message):
        guide, hint = "live-blood", "Check the State fields and the compiler diagnostic in src/main.blood."
    elif "Blood " in message and ("BLOOD" in message or "PATH" in message):
        guide, hint = GUIDES["doctor"]
    elif command == "release" and any(word in message.lower() for word in ("signing", "certificate", "notar")):
        guide, hint = "signing", "Check your signing identity and platform tools."
    else:
        guide, hint = GUIDES.get(command, ("cli", f"Check capillary {command} --help for usage."))
    return f"{hint}\nhttps://usecapillary.com/docs#guide-{guide}"
