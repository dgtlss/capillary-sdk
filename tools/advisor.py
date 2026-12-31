"""Offline, evidence-based security reviews for Capillary desktop applications."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import re
import secrets
import stat

from warden import LITERAL, SEVERITIES, TOKEN


def _check(key, area, title, category, requirements, guidance):
    return dict(id=key, area=area, title=title, top10=category + ":2025",
                asvs=["v5.0.0-" + number for number in requirements.split()], guidance=guidance)


# ASVS references point to related web application requirements. Platform-specific
# release checks deliberately omit a reference where there is no direct equivalent.
_DESKTOP = (
    _check("AUTH-1", "Authentication", "Identify who can unlock the app", "A07", "6.1.3 6.3.4",
           "List each entry point, including deep links and restored windows. Test that each enforces "
           "the intended sign-in or OS account boundary before displaying private data."),
    _check("SESSION-1", "Sessions", "Clear private state on sign-out", "A07", "7.4.1 14.3.1",
           "Sign out with two windows open, switch accounts and restart. Check that cached views, "
           "pending replies and saved credentials cannot restore the previous session."),
    _check("STORE-1", "Storage", "Keep credentials out of ordinary app data", "A04", "14.2.4 14.3.3",
           "Use test credentials and inspect the bundle, web storage, SQLite, settings and backups. "
           "Keep secrets in a platform credential store and test behavior when it is locked."),
    _check("STORE-2", "Storage", "Contain file reads and writes", "A01", "5.3.2",
           "Trace imports, exports and plugin file operations to user-approved locations. Verify "
           "that unexpected paths and links cannot extend those grants."),
    _check("BRIDGE-1", "Bridge isolation", "Limit each window's native access", "A01", "8.2.1 8.3.1",
           "Compare each window's permissions and commands with its job. Test that a secondary "
           "window cannot invoke a privileged command or use a service through another window."),
    _check("BRIDGE-2", "Bridge isolation", "Validate messages in native handlers", "A05", "2.2.1 2.2.2 1.2.4",
           "Reject unexpected types, fields and sizes in Blood before any side effect. Check that "
           "queries use bound parameters and renderer input cannot select an arbitrary helper."),
    _check("BRIDGE-3", "Bridge isolation", "Isolate untrusted pages and frames", "A02", "3.5.5 15.2.3",
           "Check that navigation and embedded frames cannot give remote content access to a "
           "privileged bridge. Verify message origins and disable development tools in releases."),
    _check("NET-1", "Network", "Restrict outbound destinations", "A02", "13.2.4 15.3.2",
           "Inventory HTTP grants, plugin traffic, external links and network jobs. Check that "
           "redirects cannot send requests to unapproved hosts and that offline mode stays offline."),
    _check("LOG-1", "Logging and privacy", "Redact traces and support exports", "A09", "16.2.5 16.5.1",
           "Exercise an error using synthetic personal data and a test token. Inspect logs, traces, "
           "crash reports and exported diagnostics for those values before sharing them."),
    _check("UPDATE-1", "Updates", "Authenticate updates before installation", "A08", "",
           "For each channel, test a staged upgrade and rejection of altered packages or an "
           "unexpected publisher. For manual upgrades, document how users verify the replacement."),
    _check("DIST-1", "Distribution", "Verify the distributed artifact", "A08", "",
           "Check a fresh download against the intended publisher and release receipt. Validate "
           "signatures and notarization where supported, including bundled helpers and installers."),
    _check("DIST-2", "Distribution", "Review dependency origins and changes", "A03", "15.1.2 15.2.4",
           "Compare the release inventory with capillary.lock, frontend locks and trusted sources. "
           "Review plugin permission changes and account for bundled native dependencies."),
)

_CONNECTED = (
    _check("AUTH-2", "Authentication", "Bind OAuth callbacks to the initiating sign-in", "A07", "10.1.2 10.2.1",
           "For browser sign-in, use authorization code with PKCE and bind each response to its "
           "original transaction. Test cancellation, stale callbacks and a second sign-in window."),
    _check("SESSION-2", "Sessions", "Enforce session lifetime and revocation", "A07", "7.3.1 7.3.2 7.4.2",
           "Exercise idle and absolute timeouts, account disablement and refresh after sign-out. "
           "Check that the service rejects invalidated sessions even after the app resumes."),
    _check("ACCESS-1", "Bridge isolation", "Enforce access at the service", "A01", "8.2.2 8.3.1",
           "Use two test accounts to check that the API enforces ownership for reads, writes and "
           "sync. Repeat with stale local state after a role change."),
    _check("NET-2", "Network", "Verify encrypted connections", "A04", "12.3.1 12.3.2",
           "Check HTTPS and WSS endpoints, including background sync. Confirm invalid certificates "
           "stop the connection and that production builds exclude local HTTP test exceptions."),
    _check("NET-3", "Network", "Handle interrupted operations safely", "A10", "13.2.6 16.5.2 16.5.3",
           "Interrupt a write and a permission check. Verify bounded retries, no duplicate actions, "
           "and no access until authorization succeeds again."),
    _check("PRIVACY-1", "Logging and privacy", "Limit what leaves the device", "A06", "14.2.1 14.2.3",
           "Compare captured test traffic with the disclosed purposes and recipients. Check that "
           "tokens stay out of URLs and that disabling optional telemetry stops transmission."),
)

_SENSITIVE = (
    _check("AUTH-3", "Authentication", "Protect account recovery and high-risk actions", "A07", "6.4.3 6.4.4 7.5.3",
           "Test lost-factor recovery without weakening identity checks. Require fresh verification "
           "for sensitive actions such as bulk export or changing a recovery method."),
    _check("STORE-3", "Storage", "Enforce data retention and deletion", "A06", "14.1.1 14.1.2 14.2.7",
           "Classify sensitive fields and set protection and retention rules for each copy. Trace "
           "a deleted test record through local caches, exports, synchronized replicas and backups."),
    _check("BRIDGE-4", "Bridge isolation", "Minimize privileged replies", "A01", "8.2.3 15.3.1",
           "Review command results, state subscriptions and plugin events for each role. Confirm "
           "that unauthorized fields never reach a renderer, even when hidden by the UI."),
    _check("LOG-2", "Logging and privacy", "Exercise security alerts and log protection", "A09", "16.3.2 16.4.2 16.4.3",
           "Generate a denied sensitive operation. Trace it to a protected audit record and the "
           "expected responder, then verify that ordinary users cannot alter the record."),
    _check("DIST-3", "Distribution", "Limit access to signing and publishing secrets", "A03", "13.3.2 13.3.4",
           "Review who can sign, change update feeds or publish releases. Rehearse revoking a "
           "publisher credential and restoring the release process with a test identity."),
)

PROFILES = {"desktop": _DESKTOP, "connected": _DESKTOP + _CONNECTED,
            "sensitive": _DESKTOP + _CONNECTED + _SENSITIVE}


def _unique(pairs):
    values = dict(pairs)
    if len(values) != len(pairs):
        raise ValueError("Duplicate JSON key.")
    return values


def _invalid_constant(value):
    raise ValueError("Expected a JSON number.")


def _linked(info):
    return stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT


def _read(path, *, folder=None, limit=16384):
    try:
        info = os.stat(path, dir_fd=folder, follow_symlinks=False)
    except FileNotFoundError:
        return None
    if _linked(info) or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > limit:
        raise ValueError(f"Expected a regular, unlinked {path.name} up to {limit} bytes.")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags, dir_fd=folder), "rb") as source:
        if not os.path.samestat(info, os.fstat(source.fileno())):
            raise ValueError(f"{path.name} changed during review.")
        raw = source.read(limit + 1)
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_invalid_constant)
    except (ValueError, RecursionError):
        raise ValueError(f"Invalid JSON in {path.name}.") from None
    if len(raw) > limit or not isinstance(data, dict):
        raise ValueError(f"Expected a JSON object in {path.name} up to {limit} bytes.")
    return data


@contextmanager
def _scope(project, profile, *, create=False):
    """Use only fixed directory names and validated identities, without following links."""
    if not isinstance(profile, str) or profile not in PROFILES:
        raise ValueError("Choose a desktop, connected or sensitive review.")
    if not isinstance(project, (str, os.PathLike)):
        raise ValueError("Expected a project directory.")
    folder = None
    try:
        root = Path(project).resolve(strict=True)
        app = _read(root / "capillary.json", limit=1024 * 1024)
        app_id = app and app.get("id")
        if (not isinstance(app_id, str) or len(app_id) > 180
                or not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z][A-Za-z0-9-]*)+", app_id)
                or TOKEN.search(app_id.encode()) or not isinstance(app.get("version"), str)
                or len(app["version"]) > 64
                or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", app["version"])):
            raise ValueError("Expected a reverse DNS id and three-part version in capillary.json.")
        # Pin each directory on POSIX. Windows uses full paths and checks reparse points.
        path = root
        if os.name != "nt":
            flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
            folder = os.open(root, flags)
            path = Path()
        for part in (".capillary", "advisor", "app-" + app_id, profile):
            path /= part
            if create:
                try:
                    os.mkdir(path, mode=0o700, dir_fd=folder)
                except FileExistsError:
                    pass
            try:
                info = os.stat(path, dir_fd=folder, follow_symlinks=False)
            except FileNotFoundError:
                if create:
                    raise
                path = None
                break
            if _linked(info) or not stat.S_ISDIR(info.st_mode):
                raise ValueError("Advisor requires real directories without links or reparse points.")
            if folder is not None:
                child = os.open(path, flags, dir_fd=folder)
                os.close(folder)
                folder = child
                path = Path()
        yield app, path, folder
    except (OSError, RuntimeError) as error:
        raise ValueError(f"Cannot access local Advisor files: {error}") from None
    finally:
        if folder is not None:
            os.close(folder)


def _text(value, name, limit):
    if not isinstance(value, str) or not value.strip() or not value.isprintable() or len(value) > limit:
        raise ValueError(f"Provide a single-line {name} of 1 to {limit} printable characters.")
    raw = value.encode()
    if TOKEN.search(raw) or LITERAL.search(raw):
        raise ValueError(f"Possible credential in {name}. Use a private reference instead.")
    return value.strip()


def _answer(status, owner, evidence, expires):
    if status not in ("verified", "failed", "na"):
        raise ValueError("Record a verified, failed or na review.")
    try:
        if not isinstance(expires, str) or date.fromisoformat(expires).isoformat() != expires:
            raise ValueError
    except ValueError:
        raise ValueError("Use a valid YYYY-MM-DD expiry date.") from None
    return dict(status=status, owner=_text(owner, "owner", 128),
                evidence=_text(evidence, "evidence reference", 1024), expires=expires)


def _saved(path, folder, app_id, profile, check_id):
    data = _read(path, folder=folder)
    if data is None:
        return None
    if (type(data.get("schema")) is not int or data["schema"] != 1 or data.get("appId") != app_id
            or data.get("profile") != profile or data.get("id") != check_id):
        raise ValueError(f"Unexpected Advisor schema or scope in {check_id}.json.")
    return _answer(data.get("status"), data.get("owner"), data.get("evidence"), data.get("expires"))


def record(project, *, profile, check_id, status, owner, evidence, expires):
    """Replace one answer atomically. A review never rewrites another check."""
    if not isinstance(profile, str) or not any(c["id"] == check_id for c in PROFILES.get(profile, ())):
        raise ValueError("Choose a check ID from the selected Advisor profile.")
    answer = _answer(status, owner, evidence, expires)
    with _scope(project, profile, create=True) as (app, directory, folder):
        path = directory / (check_id + ".json")
        _saved(path, folder, app["id"], profile, check_id)
        data = dict(schema=1, appId=app["id"], profile=profile, id=check_id, **answer)
        temp = directory / ("." + secrets.token_hex(12) + ".tmp")
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=folder)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as output:
                json.dump(data, output, indent=2, ensure_ascii=False)
                output.write("\n")
            os.replace(temp, path, src_dir_fd=folder, dst_dir_fd=folder)
        except BaseException:
            os.unlink(temp, dir_fd=folder)
            raise
    return data


# Link only known Warden rules. A title, file name or finding detail is not a
# reliable identifier and may carry private data from the external report.
_WARDEN = {
    "W-LOCK": "DIST-2",
    "W-NEW-PLUGIN-PERMISSION": "DIST-2",
    "W-RECEIPT": "DIST-1",
    "W-SIGNING": "DIST-1",
    "W-LOCAL-UPDATES": "UPDATE-1",
    "W-MANUAL-UPDATES": "UPDATE-1",
    "W-SPARKLE-KEY": "UPDATE-1",
    "W-NEW-PERMISSION": "BRIDGE-1",
    "W-NEW-COMMAND": "BRIDGE-1",
    "W-NEW-SERVICE": "BRIDGE-1",
    "W-CREDENTIAL": "STORE-1",
    "W-SOURCE-MAP": "DIST-1",
    "W-CSP": "BRIDGE-3",
    "W-DEV-CLIENT": "BRIDGE-3",
    "W-FRONTEND": "DIST-1",
    "W-HELPERS": "BRIDGE-2",
    "W-LOCAL-HTTP": "NET-1",
    "W-INVENTORY": "BRIDGE-1",
    "W-INACTIVE-GRANT": "BRIDGE-1",
    "W-UNUSED-SERVICE": "BRIDGE-1",
    "W-SHARED-GRANT": "BRIDGE-1",
}


def _links(report, app):
    links = {}
    if report is None:
        return links
    if (not isinstance(report, dict) or type(report.get("schema")) is not int or report["schema"] != 1
            or report.get("kind") != "warden" or report.get("appId") != app["id"]
            or report.get("version") != app["version"] or report.get("profile") not in ("ci", "production")
            or not isinstance(report.get("findings"), list)):
        raise ValueError("Expected a Warden report for this app ID and version.")
    seen = set()
    for finding in report["findings"]:
        if (not isinstance(finding, dict) or not isinstance(finding.get("id"), str)
                or not re.fullmatch(r"W-[A-Z0-9-]{1,80}", finding["id"])
                or finding.get("severity") not in SEVERITIES
                or not isinstance(finding.get("fingerprint"), str)
                or not re.fullmatch(r"[0-9a-f]{64}", finding["fingerprint"])
                or finding["fingerprint"] in seen):
            raise ValueError("Invalid Warden finding reference.")
        seen.add(finding["fingerprint"])
        rule = finding["id"]
        key = _WARDEN.get(rule)
        if rule.startswith("W-PLUGIN-"):
            key = "DIST-2"
        elif rule.startswith("W-UPDATES-"):
            key = "UPDATE-1"
        links.setdefault(key, []).append({name: finding[name] for name in ("id", "severity", "fingerprint")})
    return links


def review(project, *, profile="desktop", warden=None):
    """Read current evidence without writing files or executing project code."""
    checks = []
    today = datetime.now(timezone.utc).date().isoformat()
    with _scope(project, profile) as (app, directory, folder):
        links = _links(warden, app)
        for item in PROFILES[profile]:
            key = item["id"]
            check = dict(item, asvs=list(item["asvs"]), status="unknown", owner="", evidence="", expires="",
                         warden=links.get(key, []))
            if directory is not None:
                answer = _saved(directory / (key + ".json"), folder, app["id"], profile, key)
                if answer:
                    check.update(answer)
                    if answer["expires"] < today:
                        check.update(status="expired", recordedStatus=answer["status"])
            checks.append(check)
    coverage = dict(verified=sum(c["status"] == "verified" for c in checks), total=len(checks))
    return dict(schema=1, kind="advisor", appId=app["id"], version=app["version"], profile=profile,
                checks=checks, coverage=coverage, unlinkedWarden=links.get(None, []))
