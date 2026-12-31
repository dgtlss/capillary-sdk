"""Explicit receipt-based publication and channel recovery."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import quote, urlsplit
import xml.etree.ElementTree as ET

import publish_hosts as hosts
import updates


PROVIDERS = ("local", "custom", "s3", "r2", "github")
CHANNELS = ("stable", "beta", "nightly")
VERSION = r"[0-9]+\.[0-9]+\.[0-9]+"


def destination_arguments(parser):
    parser.add_argument("--provider", choices=PROVIDERS, help="publishing service (or set in publish.json)")
    parser.add_argument("--destination", help="folder, HTTPS directory, s3://bucket/prefix or GitHub owner/repo")
    parser.add_argument("--region", help="AWS region for S3")
    parser.add_argument("--account-id", help="Cloudflare account ID for R2")


def publish_arguments(parser):
    destination_arguments(parser)
    if "--dry-run" not in parser._option_string_actions:
        parser.add_argument("--dry-run", action="store_true", help="verify inputs and show the publishing plan offline")
    parser.add_argument("--stage", action="store_true", help="upload versioned files and hold feeds for promotion")


def arguments(parser):
    parser.add_argument("--publish", action="store_true", help="publish verified outputs after release")
    publish_arguments(parser)


def commands(commands):
    for name, description, action in (
        ("publish", "publish previously signed releases from JSON receipts", from_receipts),
        ("history", "list local publication records for this channel and destination", history),
        ("promote", "activate a staged release on its original channel", restore),
        ("rollback", "restore previously published feeds on this channel", restore),
    ):
        parser = commands.add_parser(name, help=description)
        parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
        parser.add_argument("--channel", choices=CHANNELS, default="stable")
        if name == "publish":
            publish_arguments(parser)
            parser.add_argument("--receipt", type=Path, action="append", required=True,
                                help="JSON distribution receipt, repeat once per platform")
        else:
            destination_arguments(parser)
            if name != "history":
                parser.add_argument("record", help="record ID from history")
                parser.add_argument("--dry-run", action="store_true")
        parser.set_defaults(publish_action=action)


def destination(args):
    profile = Path.home() / ".config/capillary/publish.json"
    settings = json.loads(profile.read_text(encoding="utf-8-sig")) if profile.exists() else {}
    keys = ("provider", "destination", "region", "account_id")
    if (not isinstance(settings, dict) or settings.keys() - set(keys)
            or not all(isinstance(value, str) for value in settings.values())):
        raise ValueError(f"Expected only string settings {', '.join(keys)} in {profile}.")
    provider, dest, region, account = (getattr(args, key, None) or settings.get(key) for key in keys)
    if provider not in PROVIDERS or not dest or args.channel not in CHANNELS:
        raise ValueError("Set --provider and --destination or configure ~/.config/capillary/publish.json.")
    if provider == "local":
        dest = str(Path(dest).expanduser().resolve())
    elif provider == "github":
        if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_-][A-Za-z0-9_.-]*", dest):
            raise ValueError("Use --destination OWNER/REPOSITORY for GitHub.")
    elif provider == "custom":
        updates.validate({"url": dest})
        dest = dest.rstrip("/")
    else:
        if (not re.fullmatch(r"s3://[a-z0-9][a-z0-9.-]{1,61}[a-z0-9](?:/[A-Za-z0-9._~-]+)*/?", dest)
                or any(part in (".", "..") for part in urlsplit(dest).path.split("/"))):
            raise ValueError("Use --destination s3://bucket/optional-prefix for S3 or R2.")
        dest = dest.rstrip("/")
        if provider == "r2" and not re.fullmatch("[0-9a-f]{32}", account or ""):
            raise ValueError("R2 needs --account-id with your 32-character Cloudflare account ID.")
        if provider == "s3" and not re.fullmatch("[a-z0-9-]+", region or ""):
            raise ValueError("S3 needs --region, for example us-east-1.")
    if provider != "github" and args.channel != "stable":
        dest = str(Path(dest) / args.channel) if provider == "local" else dest + "/" + args.channel
    if provider == "local" and Path(dest).is_symlink():
        raise ValueError("Refusing to publish into a linked channel directory.")
    target = dict(provider=provider, destination=dest, channel=args.channel)
    if provider == "s3":
        target["region"] = region
    if provider == "r2":
        target["account_id"] = account
    return target


def connect(target):
    provider, dest = target["provider"], target["destination"]
    if provider == "github":
        return hosts.GitHub(dest, target["channel"])
    if provider == "local":
        return hosts.Local(dest)
    if provider == "custom":
        return hosts.Custom(dest)
    return hosts.Bucket(dest, target.get("region", "auto"), target.get("account_id"))


def validate_receipt(report, config, channel):
    if (not isinstance(report, dict) or any(report.get(k) != config[k] for k in ("id", "name", "version"))
            or report.get("channel") != channel or report.get("platform") not in ("macos", "windows")
            or not re.fullmatch(VERSION, str(report.get("version")))):
        raise ValueError("Receipt must match the project ID, name, version, platform and channel.")
    mac = report["platform"] == "macos"
    if mac:
        submissions = report.get("submissions")
        if not isinstance(submissions, dict) or not all(isinstance(submissions.get(k), str) and
                                                        submissions[k].strip() for k in ("app", "dmg")):
            raise ValueError("Missing Apple notarization submissions.")
    elif not isinstance(report.get("thumbprint"), str) or not re.fullmatch("[0-9A-Fa-f]{40}", report["thumbprint"]):
        raise ValueError("Missing Windows signing thumbprint.")
    base = f"{config['name']}-{config['version']}-" + ("macos-arm64" if mac else "windows-x64")
    files = report.get("sha256")
    if not isinstance(files, dict) or not all(isinstance(v, str) and re.fullmatch("[a-f0-9]{64}", v)
                                              for v in files.values()):
        raise ValueError("Invalid sha256 receipt entries.")
    expected = {base + ".zip"}
    if mac:
        expected.add(base + ".dmg")
    feed = None
    if "updates" in config:
        feed = config["id"] + (".xml" if mac else ".appinstaller")
        relative = feed if channel == "stable" else f"{channel}/{feed}"
        if report.get("feed") != updates.url(config, relative):
            raise ValueError("Receipt feed URL differs from the configured channel.")
        expected.add(feed)
        if mac:
            expected.update(name for name in files if re.fullmatch(re.escape(base) + "-from-" + VERSION + r"\.delta", name))
        else:
            expected.add(base + ".msix")
    elif "feed" in report:
        raise ValueError("Unexpected feed for a project without updates.")
    if files.keys() != expected:
        raise ValueError(f"Missing or unexpected artifacts for {base}.")
    return feed


def validate_feed(report, data):
    """Bind every update URL to one of the checked downloads, including deltas."""
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        raise ValueError("Invalid release feed XML.") from None
    directory = report["feed"].rsplit("/", 1)[0] + "/"
    if report["platform"] == "macos":
        item = root.find("channel/item")
        if (item is None or root.findtext("channel/{*}bundleIdentifier") != report["id"]
                or item.findtext("{*}version") != report["version"]):
            raise ValueError("Unexpected Sparkle app or version.")
        archive = next(name for name in report["sha256"] if name.endswith(".zip"))
        enclosure = item.find("enclosure")
        links = {el.get("url") for el in root.iterfind(".//{*}enclosure")}
        wanted = {directory + quote(name) for name in report["sha256"] if name.endswith((".zip", ".delta"))}
        if links != wanted or enclosure is None or enclosure.get("url") != directory + quote(archive):
            raise ValueError("Sparkle downloads do not match the receipt.")
    else:
        package = root.find("{*}MainPackage")
        name = next(name for name in report["sha256"] if name.endswith(".msix"))
        if (package is None or root.get("Uri") != report["feed"] or package.get("Uri") != directory + quote(name)
                or package.get("Name") != report["id"] or package.get("Version") != report["version"] + ".0"):
            raise ValueError("App Installer package does not match the receipt.")


def load_receipts(receipts, config, target, work):
    import cli
    reports, feeds, platforms = [], {}, set()
    for receipt in receipts:
        if cli.linked(receipt) or not receipt.is_file():
            raise ValueError(f"Missing or linked receipt: {receipt}")
        report = json.loads(receipt.read_text(encoding="utf-8-sig"))
        feed = validate_receipt(report, config, target["channel"])
        if report["platform"] in platforms:
            raise ValueError("Provide only one receipt per platform.")
        platforms.add(report["platform"])
        if target["provider"] == "local" and receipt.parent.resolve() == Path(target["destination"]):
            raise ValueError("Publish outside the release output directory.")
        for name, expected in report["sha256"].items():
            path = receipt.parent / name
            if cli.linked(path) or not path.is_file() or not path.stat().st_size:
                raise ValueError(f"Missing or linked release file: {path}")
            # Snapshot before hashing so a concurrent build cannot change uploaded bytes.
            copy = work / name
            shutil.copyfile(path, copy)
            with copy.open("rb") as stream:
                if hosts.digest(stream) != expected:
                    raise ValueError(f"SHA-256 mismatch for {name}.")
        if feed:
            data = (work / feed).read_bytes()
            validate_feed(report, data)
            feeds[feed] = data.decode("utf-8")
        reports.append({key: report[key] for key in ("id", "name", "version", "channel", "platform", "sha256", "feed",
                                                    "submissions", "thumbprint")
                        if key in report})
    if not reports:
        raise ValueError("Supply a release receipt.")
    return dict(reports=reports, feeds=feeds, version=config["version"])


def log_path(config, target):
    key = json.dumps([config["id"], target], sort_keys=True).encode()
    return Path.home() / ".local/share/capillary/publishing" / (hashlib.sha256(key).hexdigest() + ".json")


def records(path):
    if not path.exists():
        return []
    entries = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
        raise ValueError(f"Invalid publishing history: {path}")
    return entries


def checksum(data):
    return hashlib.sha256(data.encode()).hexdigest()


def record_id(entry):
    return checksum(json.dumps(entry, sort_keys=True))[:16]


def history(args):
    import cli
    config = cli.config_for(args.project.resolve())
    target = destination(args)
    path = log_path(config, target)
    print(f"{target['provider']} {target['destination']} ({target['channel']}) — {path}")
    for event in records(path):
        platforms = ", ".join(report["platform"] for report in event["reports"])
        print(record_id(event), event["time"], event["action"], event["version"], platforms)


def restore(args):
    import cli
    config = cli.config_for(args.project.resolve())
    target = destination(args)
    path = log_path(config, target)
    entries = records(path)
    event = next((entry for entry in entries if record_id(entry) == args.record), None)
    if not event or not event["feeds"] or (event["action"] == "stage") != (args.command == "promote"):
        raise ValueError("Select a staged record for promote or a published feed record for rollback.")
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        for report in event["reports"]:
            feed = validate_receipt(report, dict(config, version=event["version"]), args.channel)
            data = event["feeds"][feed]
            if checksum(data) != report["sha256"][feed]:
                raise ValueError(f"Changed historical feed: {feed}")
            validate_feed(report, data.encode())
            (work / feed).write_bytes(data.encode())
        execute(target, path, entries, event, work, args.command, args.dry_run)


def from_receipts(args):
    publish(args.project.resolve(), args.receipt, args)


def publish(project: Path, receipts: list[Path], args: argparse.Namespace):
    import cli
    if not getattr(args, "publish", True) and not args.dry_run:
        raise ValueError("Use --publish to opt into hosting a release.")
    config = cli.config_for(project)
    target = destination(args)
    path = log_path(config, target)
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        event = load_receipts(receipts, config, target, work)
        action = "stage" if getattr(args, "stage", False) else "publish"
        if action == "stage" and not event["feeds"]:
            raise ValueError("Staging requires update feeds.")
        execute(target, path, records(path), event, work, action, args.dry_run)


def execute(target, path, entries, event, work, action, dry_run):
    import cli
    feeds = event["feeds"]
    downloads = {name: value for report in event["reports"] for name, value in report["sha256"].items()
                 if name not in feeds}
    if target["provider"] == "github" and any(" " in name for name in downloads):
        raise ValueError("GitHub renames assets with spaces. Use an app name without spaces or another provider.")
    uploading = action in ("publish", "stage")
    label = "Dry run" if dry_run else "Publishing"
    print(f"{label} {event['version']} to {target['provider']} {target['destination']} ({target['channel']})")
    for name in downloads:
        print("Upload" if uploading else "Verify", name)
    for name in feeds:
        print("Hold" if action == "stage" else "Activate", name)
    if dry_run:
        return

    host = connect(target)
    changes = {}
    if action != "stage":
        for name, data in feeds.items():
            previous = next((entry for entry in reversed(entries) if entry["action"] != "stage"
                             and name in entry["feeds"]), None)
            current, token = host.read(name)
            if current == checksum(data):
                continue  # retry after a partial publication
            if current != (checksum(previous["feeds"][name]) if previous else None):
                raise ValueError(f"Live feed differs from publication history: {name}. Check the destination.")
            if previous:
                old, new = (tuple(map(int, version.split("."))) for version in (previous["version"], event["version"]))
                if (new <= old and action != "rollback") or (new >= old and action == "rollback"):
                    raise ValueError(f"Use a newer version to publish or promote, or an older version to roll back {name}.")
            changes[name] = token

    path.parent.mkdir(parents=True, exist_ok=True)
    with cli.locked(path.parent.resolve()), tempfile.TemporaryDirectory(dir=path.parent) as folder:
        if records(path) != entries:
            raise ValueError("Publishing history changed. Retry after the other publisher finishes.")
        pending = Path(folder) / path.name
        entry = dict(event, action=action, time=datetime.now(timezone.utc).isoformat())
        pending.write_text(json.dumps(entries + [entry], indent=2) + "\n", encoding="utf-8")
        for name, expected in downloads.items():
            current, _ = host.read(name)
            if current is None and uploading:
                host.write(work / name, None)
                current, _ = host.read(name)
            if current != expected:
                raise ValueError(f"Missing or conflicting hosted download: {name}. Never replace versioned files.")
        for name, token in changes.items():
            host.write(work / name, token)
            if host.read(name)[0] != checksum(feeds[name]):
                raise ValueError(f"Hosted feed failed verification: {name}")
        pending.replace(path)
    print(f"Recorded {action} {record_id(entry)} in {path}")
