"""Local, bounded security reports for Studio's session bridge."""
import json
import time

import cli
import security

STATUSES = ("failed", "expired", "unknown", "verified", "na")


def fields(row, *names):
    if not all(isinstance(row[key], str) for key in names):
        raise ValueError("Invalid report text.")
    return {key: row[key] for key in names}


def labels(values):
    if not isinstance(values, list) or not all(isinstance(s, str) for s in values):
        raise ValueError("Invalid report list.")
    return values


def project_report(warden, advisor, previous):
    """Keep review evidence, owner names, raw inspection output and source out of the webview."""
    findings = []
    changes = None
    added = set()
    if previous:
        added = set(labels(warden["changes"]["added"]))
        resolved = set(labels(warden["changes"]["resolved"]))
        changes = dict(time=previous["time"], added=len(added),
                       resolved=[fields(f, "id", "title", "path") for f in previous["warden"]["findings"]
                                 if f["fingerprint"] in resolved])
    for f in warden["findings"]:
        item = fields(f, "id", "severity", "title", "detail", "fix", "path")
        item["added"] = f["fingerprint"] in added
        findings.append(item)
    findings.sort(key=lambda f: security.LEVELS.index(f["severity"]))
    checks = []
    for check in advisor["checks"]:
        item = fields(check, "id", "area", "title", "status", "guidance", "expires", "top10")
        item["asvs"] = labels(check["asvs"])
        item["warden"] = sorted(set(labels([ref["id"] for ref in check["warden"]])))
        checks.append(item)
    checks.sort(key=lambda c: STATUSES.index(c["status"]))
    plugins = [dict(fields(p, "name", "version"), permissions=labels(p["permissions"]),
                    verified=p["verified"] is True) for p in warden["plugins"]]
    windows = [dict(fields(w, "id"), permissions=labels(w["permissions"]), commands=labels(w["commands"]))
               for w in warden["windows"]]
    coverage = advisor["coverage"]
    if (coverage["total"] != len(checks) or coverage["verified"] != sum(c["status"] == "verified" for c in checks)
            or warden["failOn"] not in security.LEVELS):
        raise ValueError("Inconsistent coverage.")
    return dict(time=int(time.time()), findings=findings, changes=changes, plugins=plugins,
                windows=windows, services=labels(warden["services"]), checks=checks,
                verified=coverage["verified"], profile=advisor["profile"],
                passed=warden["passed"] is True, failOn=warden["failOn"])


def scan(root, config, profile, baselines, spec=None):
    # Never compare a missing window inventory with a previous inspected scan.
    inspected = spec is not None
    previous = baselines.get(inspected)
    if root.resolve() != root or cli.config_for(root) != config:
        raise ValueError("Project changed. Refresh before scanning.")
    result = security.snapshot(root, spec=spec, baseline=previous["warden"] if previous else None,
                               profile=profile)
    warden, advisor = result["warden"], result["advisor"]
    if (warden["appId"] != config["id"] or advisor["appId"] != config["id"]
            or warden["version"] != config["version"] or advisor["profile"] != profile
            or warden["profile"] != "production" or warden["coverage"]["windows"] is not inspected
            or bool(warden["windows"]) != inspected
            or root.resolve() != root or cli.config_for(root) != config):
        raise ValueError("The scan does not match this project.")
    report = project_report(warden, advisor, previous)
    if len(json.dumps(report)) > 256 * 1024:
        raise ValueError("Security report exceeds Studio's session budget.")
    baselines[inspected] = dict(time=report["time"], warden=warden)
    return report
