"""Scan every reviewed plugin release without importing, building or running its code."""
import argparse
from functools import lru_cache
import hashlib
import json
import re
import subprocess

import plugin_install
import plugin_registry as registry
import plugin_spec as spec

SDK = "dgtlss/capillary-sdk"
OFFICIAL = {"login": "dgtlss", "id": 32520453}
REVIEW = {
    "dynamic code": r"\b(?:eval|Function|import|require|WebAssembly\.instantiate)\s*\(",
    "process execution": r"\b(?:child_process|CreateProcess[AW]?|ShellExecute[AW]?|system|popen|exec\w*|spawn\w*|process\.run)\b",
    "filesystem or environment": r"\b(?:node:fs|process\.env|getenv|fopen|localStorage|sessionStorage)\b",
    "network access": r"\b(?:fetch|WebSocket|XMLHttpRequest|sendBeacon|http\.request|socket|connect)\s*\(|\bnode:(?:https?|net|tls)\b",
    "HTML injection": r"\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b",
    "native or external dependencies": (r"\b(?:extern|dlopen|LoadLibrary[AW]?|Dep\s*\{|"
                                        r"import\s{1,32}(?:[^;\n]{1,256}from\s*)?['\"](?!node:)[^.])"),
}
SECRET = re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[\w]{60,})\b")


def ref(item):
    return f"{item['name']}@{item['version']}"


def reviewed_catalog():
    # A generated digest checks the same bounded read that the installer decodes.
    digest = hashlib.sha256(registry.generate()).hexdigest()
    return registry.catalog(pin=digest)


def api(path):
    """Only validated owner, repository, issue number and commit components reach gh."""
    result = subprocess.run(["gh", "api", "--hostname", "github.com", "--method", "GET", "repos/" + path],
                            capture_output=True, timeout=30)
    if result.returncode:
        raise ValueError(f"GitHub GET failed for {path}. Check gh authentication and read permissions.")
    data = spec.parse(result.stdout)
    if not isinstance(data, dict):
        raise ValueError(f"Invalid GitHub response for {path}.")
    return data


def matches_account(account, publisher):
    return (isinstance(account, dict) and account.get("type") == "User"
            and account.get("login") == publisher["login"] and type(account.get("id")) is int
            and account["id"] == publisher["id"])


def verify_github(package, publisher, repository, release, get_repo):
    repo = get_repo(repository)
    if (repo.get("full_name") != repository or repo.get("private") is not False
            or not matches_account(repo.get("owner"), publisher)):
        raise ValueError("Public GitHub repository owner or account ID mismatch.")
    if repository == SDK:
        return

    number, commit = release["issue"], release["commit"]
    issue = api(f"{SDK}/issues/{number}")
    if ("pull_request" in issue or issue.get("html_url") != f"{registry.REPO}/issues/{number}"
            or not matches_account(issue.get("user"), publisher)):
        raise ValueError("Expected a submission issue opened by the registered repository owner.")
    url = f"{package['repository']}/commit/{commit}"
    body = issue.get("body")
    if (issue.get("title") != "[Plugin] " + ref(package) or not isinstance(body, str)
            or not re.search(r"(?<!\S)" + re.escape(url) + r"(?=\s|$)", body)
            or not re.search(r"\b" + package["sha256"] + r"\b", body)):
        raise ValueError(f"Issue #{number} must identify this release, commit URL and package SHA-256.")
    if api(f"{repository}/commits/{commit}").get("sha") != commit:
        raise ValueError("GitHub commit SHA mismatch.")

    # Git blob IDs bind the packaged bytes to that commit without checking out upstream code.
    tree = api(f"{repository}/git/trees/{commit}?recursive=1")
    if tree.get("truncated") is not False or not isinstance(tree.get("tree"), list):
        raise ValueError("Incomplete GitHub source tree.")
    blobs = {entry.get("path"): entry.get("sha") for entry in tree["tree"]
             if isinstance(entry, dict) and entry.get("mode") in ("100644", "100755") and entry.get("type") == "blob"}
    prefix = release.get("directory", "")
    for path, source in package["files"].items():
        raw = source.encode("utf-8")
        blob = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw, usedforsecurity=False).hexdigest()
        if blobs.get(prefix + path) != blob:
            raise ValueError(f"{path} differs from the submitted commit.")


def check_publisher(package, publishers, get_repo):
    scope = package["name"][1:].split("/")[0]
    publisher = publishers.get(scope)
    if scope == "capillary":
        if package["repository"] != registry.REPO:
            raise ValueError("Reserved @capillary scope requires the SDK repository and owner.")
        repository, release = SDK, None
    else:
        if (not isinstance(publisher, dict) or not isinstance(publisher.get("login"), str)
                or not re.fullmatch("[A-Za-z0-9-]{1,39}", publisher["login"]) or publisher["login"].lower() != scope
                or type(publisher.get("id")) is not int or publisher["id"] <= 0):
            raise ValueError("Register the GitHub login matching the scope and its numeric account ID.")
        match = re.fullmatch(r"https://github\.com/([A-Za-z0-9-]+)/([A-Za-z0-9_.-]{1,100})", package["repository"])
        if not match or match[1] != publisher["login"] or match[2] in (".", ".."):
            raise ValueError("Expected a public GitHub repository under the publisher login.")
        repository = match[1] + "/" + match[2]
        releases = publisher.get("releases")
        release = releases.get(ref(package)) if isinstance(releases, dict) else None
        if (repository.lower() == SDK or not isinstance(release, dict)
                or type(release.get("issue")) is not int or release["issue"] <= 0
                or not isinstance(release.get("commit"), str) or not re.fullmatch("[0-9a-f]{40}", release["commit"])
                or not isinstance(release.get("directory", ""), str)
                or not re.fullmatch(r"(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*/)*", release.get("directory", ""))):
            raise ValueError("Expected a community submission issue, full commit SHA and optional source directory.")
    if get_repo:
        verify_github(package, publisher, repository, release, get_repo)


def check_sources(package, errors, review):
    label = ref(package)
    if package["permissions"]:
        review.append(f"{label} permissions {', '.join(package['permissions'])}")
    if "native" in package:
        review.append(f"{label} native helper")
    if not (package["files"].get("tests/test.mjs", "").strip()
            or "blood" in package and package["files"].get("tests/test.blood", "").strip()):
        errors.append(f"{label} has no plugin test suite.")
    for path, source in sorted(package["files"].items()):
        if SECRET.search(source):
            errors.append(f"{label} {path} possible embedded credential. Remove and rotate it.")
        if not path.endswith((".blood", ".c", ".h", ".js", ".mjs", ".ts", ".css")):
            continue
        for reason, pattern in REVIEW.items():
            match = re.search(pattern, source)
            if match:
                line = source.count("\n", 0, match.start()) + 1
                review.append(f"{label} {path}:{line} {reason}")


def scan(catalog, publishers, github=False):
    packages = catalog["plugins"]
    errors, review = [], []
    get_repo = lru_cache(maxsize=128)(api) if github else None
    if (not isinstance(publishers, dict) or publishers.get("capillary") != OFFICIAL
            or type(publishers["capillary"]["id"]) is not int):
        raise ValueError("Expected the reserved @capillary login and numeric ID in publishers.json.")
    known = {ref(p) for p in packages}
    advised = set()
    for advisory in catalog["advisories"]:
        label = ref(advisory)
        if label not in known:
            errors.append(f"Unknown advisory release {label}.")
        advised.add(label)
        review.append(f"{label} advisory {advisory['message']}")

    resolved = 0
    for package in packages:
        label = ref(package)
        try:
            check_publisher(package, publishers, get_repo)
        except ValueError as error:
            errors.append(f"{label} {error}")
        check_sources(package, errors, review)
        if package.get("retired"):
            review.append(f"{label} retired {package['retired']}")
            continue
        for system in package["platforms"]:
            try:
                graph = plugin_install._resolve({package["name"]: package["version"]}, {}, catalog, set(), system=system)
            except ValueError as error:
                errors.append(f"{label} {error}")
                continue
            resolved += 1
            for dependency in graph.values():
                if ref(dependency) in advised:
                    errors.append(f"{label} on {system} resolves to advised {ref(dependency)}.")
    return {"versions": len(packages), "resolutions": resolved, "github": github, "errors": errors, "review": review}


def check_catalog(catalog, github=False):
    publishers = spec.parse((registry.ROOT / "publishers.json").read_bytes())
    return scan(catalog, publishers, github)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--github", action="store_true", help="verify submissions and owners with authenticated gh API reads")
    parser.add_argument("--json", action="store_true", help="emit a machine-readable report")
    args = parser.parse_args(argv)
    try:
        report = check_catalog(reviewed_catalog(), args.github)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        report = {"versions": 0, "resolutions": 0, "github": args.github, "errors": [str(error)], "review": []}
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        for level in ("review", "errors"):
            for message in report[level]:
                print(level.upper(), message)
        print(f"Scanned {report['versions']} versions, {report['resolutions']} platform dependency graphs, "
              f"{len(report['review'])} review flags, {len(report['errors'])} errors.")
    return int(bool(report["errors"]))


if __name__ == "__main__":
    raise SystemExit(main())
