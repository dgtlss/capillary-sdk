"""Coordinate native signing on the host and trusted GitHub Actions runners."""
from copy import copy
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import time
from urllib.parse import quote
import zipfile

import distribution
import publishing
import windows


PLATFORMS = ("macos", "windows")
WORKFLOW = ".github/workflows/capillary-release.yml"


def arguments(parser):
    group = parser.add_argument_group("cross-platform releases")
    group.add_argument("--platform", choices=("host", *PLATFORMS, "all"), default="host",
                       help="use the local signer where possible and GitHub Actions for other targets")
    group.add_argument("--repo", metavar="OWNER/REPO", help="GitHub repository (default Git origin)")
    group.add_argument("--build-timeout", type=int, default=5400, metavar="SECONDS",
                       help="maximum wait per remote job, including approval (default 5400)")
    if "--dry-run" not in parser._option_string_actions:
        group.add_argument("--dry-run", action="store_true", help="show the build plan without signing, contacting GitHub or publishing")


def commands(commands):
    setup = commands.add_parser("release-workflow", help="create a GitHub Actions workflow for remote signing")
    setup.add_argument("project", type=Path, nargs="?", default=Path.cwd())
    setup.set_defaults(multi_action=install)
    commands.add_parser("release-worker", help="internal GitHub Actions signing job").set_defaults(multi_action=worker)


def git(project, *args):
    return subprocess.check_output(["git", "--no-replace-objects", *args], cwd=project, encoding="utf-8").rstrip("\n")


def location(project):
    root = Path(git(project, "rev-parse", "--show-toplevel")).resolve()
    path = project.relative_to(root).as_posix()
    if not re.fullmatch(r"[A-Za-z0-9._ /-]+", path):
        raise ValueError("Use a plain project path with letters, digits, spaces, dots, underscores or hyphens.")
    return root, path


def install(args):
    import cli
    project = args.project.resolve()
    cli.config_for(project)
    root, path = location(project)
    workflow = cli.local(root, WORKFLOW)
    workflow.parent.mkdir(parents=True, exist_ok=True)
    template = Path(__file__).with_name("release-workflow.yml").read_text(encoding="utf-8")
    with workflow.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(template.replace("__CAPILLARY_PROJECT__", path))
    print(f"Created {workflow}. Review and commit it, protect the capillary-signing environment, "
          "and configure dedicated runners before dispatching.")


def repository(root, repo):
    if repo is None:
        origin = git(root, "remote", "get-url", "origin")
        match = re.fullmatch(r"(?:https://github\.com/|(?:ssh://)?git@github\.com[:/])([^/]+/[^/]+?)(?:\.git)?/?", origin)
        repo = match[1] if match else ""
    if not re.fullmatch(r"[a-zA-Z0-9_-]+/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*", repo):
        raise ValueError("Specify a GitHub repository with --repo OWNER/REPO.")
    return repo


def unpack(archive, dest, *, flat=False):
    """Extract new regular files only. Reject aliases, links and Windows device names on both hosts."""
    dest.mkdir()
    try:
        with zipfile.ZipFile(archive) as packed:
            for item in packed.infolist():
                parts = item.filename.removesuffix("/").split("/")
                kind = stat.S_IFMT(item.external_attr >> 16)
                if (any(not windows.valid_component(p) or p in ("", ".", "..") for p in parts)
                        or item.filename != item.orig_filename
                        or kind not in (0, stat.S_IFREG, stat.S_IFDIR)
                        or (flat and (len(parts) != 1 or item.is_dir()))):
                    raise ValueError(f"Invalid archive entry: {item.filename}")
                if item.is_dir():
                    continue
                path = dest.joinpath(*parts)
                path.parent.mkdir(parents=True, exist_ok=True)
                with packed.open(item) as src, path.open("xb") as out:
                    shutil.copyfileobj(src, out)
    except zipfile.BadZipFile as error:
        raise ValueError("Invalid release archive.") from error


def snapshot(root, path, commit, folder):
    # Rebuild from Git objects on both machines. Never package ignored files
    # or edits made while another build was waiting for approval.
    archive = folder / "source.zip"
    tree = commit if path == "." else f"{commit}:{path}"
    git(root, "archive", "--format=zip", f"--output={archive}", tree)
    project = folder.resolve() / "source"
    unpack(archive, project)
    return project


def record_source(folder, commit, run_id=None):
    import cli
    receipts = list(folder.glob("*.json"))
    if len(receipts) != 1 or cli.linked(receipts[0]) or not receipts[0].is_file():
        raise ValueError("Expected one native release receipt.")
    receipt = receipts[0]
    report = json.loads(receipt.read_text(encoding="utf-8"))
    report["sourceCommit"] = commit
    if run_id is not None:
        report["workflowRun"] = run_id
    receipt.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


def worker(args, *, linux_builder=None):
    """Invoked only by the protected workflow. Inputs are data, never shell source."""
    import cli
    env = os.environ
    commit = env.get("GITHUB_SHA", "")
    if (env.get("GITHUB_EVENT_NAME") != "workflow_dispatch" or env.get("CAPILLARY_TARGET") != cli.SYSTEM
            or not re.fullmatch("[0-9a-f]{40}", commit) or not env.get("GITHUB_RUN_ID", "").isdigit()
            or git(Path.cwd(), "rev-parse", "HEAD") != commit):
        raise ValueError("Expected a matching GitHub Actions checkout and native signing runner.")
    options = json.loads(env["CAPILLARY_OPTIONS"])
    path = env["CAPILLARY_PROJECT"]
    if (not isinstance(options, dict) or options.get("sdk") != cli.VERSION or options.get("project") != path
            or options.get("channel") not in ("stable", "beta", "nightly")):
        raise ValueError("Runner SDK, project or channel differs from the release request.")
    out = Path(env["RUNNER_TEMP"]) / ("capillary-" + env["GITHUB_RUN_ID"])
    out.mkdir()
    with tempfile.TemporaryDirectory() as tmp:
        project = snapshot(Path.cwd(), path, commit, Path(tmp))
        if linux_builder is not None:
            linux_builder(project, out, options["channel"])
            record_source(out, commit, int(env["GITHUB_RUN_ID"]))
            return
        argv = ["release", str(project), "--platform", "host", "--output-dir", str(out),
                "--channel", options["channel"]]
        if options.get("rollout_hours") is not None:
            argv.extend(["--rollout-hours", str(int(options["rollout_hours"]))])
        for option in ("notes", "resource", "background"):
            for name in options.get(option, []):
                argv.extend(["--" + option, str(cli.local(project, name))])
        if cli.main(argv):
            raise ValueError("Native release failed.")
        record_source(out, commit, int(env["GITHUB_RUN_ID"]))


def api(repo, endpoint="", *, body=None, output=None, timeout=60):
    cmd = ["gh", "api", "--hostname", "github.com", "repos/" + repo + endpoint]
    if body is not None:
        cmd.extend(["--method", "POST", "--input", "-"])
    result = subprocess.run(cmd, check=True, timeout=timeout, stdout=output or subprocess.PIPE,
                            input=json.dumps(body).encode() if body is not None else None,
                            env=dict(os.environ, GH_PROMPT_DISABLED="1"))
    if output is None:
        return json.loads(result.stdout or b"{}")


def remote(repo, branch, commit, target, options, folder, timeout, *, workflow=WORKFLOW):
    dispatch = {"ref": branch, "return_run_details": True, "inputs": {
        "commit": commit, "target": target, "options": json.dumps(options)}}
    run_id = api(repo, f"/actions/workflows/{Path(workflow).name}/dispatches", body=dispatch).get("workflow_run_id")
    if type(run_id) is not int or run_id < 1:
        raise ValueError("GitHub did not return a run ID. Check Actions before retrying.")
    url = f"https://github.com/{repo}/actions/runs/{run_id}"
    print(f"Waiting for {target} signing at {url}", flush=True)
    run_path = f"/actions/runs/{run_id}"
    deadline = time.monotonic() + timeout
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise ValueError(f"Timed out. Check the job before retrying: {url}")
        run = api(repo, run_path, timeout=min(60, remaining))
        expected = dict(id=run_id, head_sha=commit, event="workflow_dispatch", path=workflow,
                        head_branch=branch, run_attempt=1, display_title=f"Capillary {target} {commit}")
        if any(run.get(k) != v for k, v in expected.items()):
            raise ValueError(f"Unexpected workflow, commit or attempt at {url}")
        if run.get("status") == "completed":
            if run.get("conclusion") != "success":
                raise ValueError(f"Signing failed ({run.get('conclusion')}): {url}")
            break
        time.sleep(min(5, remaining))
    name = f"capillary-{run_id}-{target}"
    matches = [a for a in api(repo, run_path + "/artifacts")["artifacts"] if a["name"] == name]
    if len(matches) != 1 or matches[0]["expired"] or type(matches[0]["id"]) is not int:
        raise ValueError(f"Expected one current {name} artifact from {url}")
    artifact = matches[0]
    archive = folder / (name + ".zip")
    with archive.open("xb") as stream:
        api(repo, f"/actions/artifacts/{artifact['id']}/zip", output=stream, timeout=900)
    if artifact.get("digest") != "sha256:" + distribution.digest(archive):
        raise ValueError(f"Artifact digest mismatch for {name}.")
    unpack(archive, folder / target, flat=True)
    return run_id


def verify(folder, target, config, channel, delta, commit, run_id):
    """Check the whole file set before any name from a receipt becomes a destination."""
    mac = target == "macos"
    base = f"{config['name']}-{config['version']}-{target}-{'arm64' if mac else 'x64'}"
    receipt = folder / (base + ".json")
    if receipt.is_symlink() or not receipt.is_file():
        raise ValueError(f"Missing {target} release receipt: {receipt.name}")
    report = json.loads(receipt.read_text(encoding="utf-8"))
    feed = publishing.validate_receipt(report, config, channel)
    if report.get("sourceCommit") != commit or report.get("workflowRun") != run_id:
        raise ValueError(f"Wrong source commit or workflow run in {receipt.name}.")
    if report["platform"] != target:
        raise ValueError(f"Wrong platform in {receipt.name}.")
    hashes = report["sha256"]
    if mac and sum(name.endswith(".delta") for name in hashes) != int(bool(delta)):
        raise ValueError("Unexpected number of macOS deltas.")
    if {p.name for p in folder.iterdir()} != set(hashes) | {receipt.name}:
        raise ValueError(f"Unexpected or missing files for {receipt.name}.")
    for name in hashes:
        item = folder / name
        if item.is_symlink() or not item.is_file() or item.stat().st_size == 0 or distribution.digest(item) != hashes[name]:
            raise ValueError(f"Invalid file or SHA-256 mismatch for {name}.")
    if feed:
        publishing.validate_feed(report, (folder / feed).read_bytes())
    try:
        with zipfile.ZipFile(folder / (base + ".zip")) as package:
            info = config["name"] + (".app/Contents/Resources/app.json" if mac else "/resources/app.json")
            if package.namelist().count(info) != 1 or package.getinfo(info).file_size > 1024 * 1024:
                raise ValueError(f"Missing or invalid app identity in {base}.zip.")
            app = json.loads(package.read(info))
            if not isinstance(app, dict) or any(app.get(k) != report[k] for k in ("id", "name", "version", "platform")):
                raise ValueError(f"Wrong app identity in {base}.zip.")
    except zipfile.BadZipFile as error:
        raise ValueError(f"Invalid application archive: {base}.zip") from error
    return receipt, [folder / name for name in sorted(hashes) if name != feed], folder / feed if feed else None


def release(project, args, system, build_local):
    import cli

    targets = PLATFORMS if args.platform == "all" else (system if args.platform == "host" else args.platform,)
    if targets == (system,):
        if system not in PLATFORMS:
            raise ValueError("Host signing requires macOS or Windows. Choose --platform macos, windows or all for Actions.")
        if args.dry_run:
            cli.config_for(project)
            print(f"Would build {args.channel} on local {system}. No signing or publishing.")
            return []
        return [build_local(project, args)]

    if args.build_timeout <= 0:
        raise ValueError("--build-timeout must be positive.")
    if system not in targets and any(getattr(args, k, None) is not None for k in
                                     ("sign", "keychain", "machine_store", "notarize", "timestamp_url")):
        raise ValueError("Signing options are local only. Configure the signing profile on the remote runner.")
    if args.helper:
        raise ValueError("Build native --helper files separately with --platform host.")
    if args.delta_from and (system != "macos" or system not in targets):
        raise ValueError("--delta-from requires a local Mac signing job.")
    if args.background and "macos" not in targets:
        raise ValueError("--background requires a macOS target.")

    root, path = location(project)
    repo = repository(root, args.repo)
    commit = git(root, "rev-parse", "HEAD")
    config = cli.config_for(project)
    options = dict(project=path, sdk=cli.VERSION, channel=args.channel, rollout_hours=args.rollout_hours)
    for key in ("notes", "resource", "background"):
        value = getattr(args, key)
        if value:
            options[key] = [item.resolve().relative_to(project).as_posix()
                            for item in (value if key == "resource" else [value])]
    output = ".capillary/distribution" + ("" if args.channel == "stable" else "/" + args.channel)
    dest = args.output_dir or cli.local(project, output)
    if cli.linked(dest):
        raise ValueError("Refusing a linked output directory.")
    dest = dest.resolve()
    print(f"{config['name']} {config['version']} ({args.channel}) at {commit} -> {dest}")
    for target in targets:
        print(f"  {target}: " + ("local signing" if target == system else f"{repo} / {WORKFLOW}"))
    if args.dry_run:
        print("Dry run only. No network, signing or publishing. Commit and push to the default branch before releasing.")
        return []
    if git(project, "status", "--porcelain", "--untracked-files=normal", "--", "."):
        raise ValueError("Commit project changes before releasing across platforms.")
    if not (root / WORKFLOW).is_file():
        raise ValueError("Run capillary release-workflow for this project, then commit and push it.")
    branch = api(repo)["default_branch"]
    if api(repo, "/branches/" + quote(branch, safe=""))["commit"]["sha"] != commit:
        raise ValueError(f"Push the exact release commit to {repo}'s default branch ({branch}) first.")

    with cli.locked(project), tempfile.TemporaryDirectory() as tmp:
        source = snapshot(root, path, commit, Path(tmp))
        if cli.config_for(source) != config:
            raise ValueError("Committed project configuration differs from the working copy.")
        for key in ("notes", "resource", "background"):
            for name in options.get(key, []):
                if not cli.local(source, name).is_file():
                    raise ValueError(f"Commit {name} inside the project before signing.")
        dest.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=dest, prefix=".capillary-release-") as staging:
            folder = Path(staging)
            payloads, receipts, feeds = [], [], []
            for target in sorted(targets, key=lambda t: t != system):
                if target == system:
                    local = copy(args)
                    local.output_dir = folder / target
                    local.project = source
                    local.resource = [source / n for n in options.get("resource", [])]
                    if args.notes:
                        local.notes = source / options["notes"][0]
                    local.background = source / options["background"][0] if args.background and target == "macos" else None
                    build_local(source, local)
                    record_source(folder / target, commit)
                    run_id = None
                else:
                    request = dict(options)
                    if target != "macos":
                        request.pop("background", None)
                        request.pop("rollout_hours", None)
                    run_id = remote(repo, branch, commit, target, request, folder, args.build_timeout)
                receipt, files, feed = verify(folder / target, target, config, args.channel,
                                              args.delta_from, commit, run_id)
                receipts.append(receipt)
                payloads.extend(files)
                if feed:
                    feeds.append(feed)
            files = payloads + receipts + feeds
            distribution.publish([(p, dest / p.name) for p in files])
            for receipt in receipts:
                print(f"Verified {dest / receipt.name}")
            return [dest / p.name for p in receipts]
