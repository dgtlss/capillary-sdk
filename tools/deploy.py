"""Opt-in release coordination for a trusted Capillary Server and protected runners."""
import argparse
import json
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import quote, urlsplit

import deploy_linux
import multibuild
import publish_hosts
import publishing
import updates


WORKFLOW = ".github/workflows/capillary-deploy.yml"
TARGETS = ("macos", "windows", "linux")


def register(commands):
    parser = commands.add_parser("deploy", allow_abbrev=False,
                                 help="plan or publish a signed three-platform release")
    parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
    parser.add_argument("--url", help="trusted HTTPS base under /releases/ (required for remote operations)")
    parser.add_argument("--channel", choices=publishing.CHANNELS, default="stable")
    parser.add_argument("--repo", help="GitHub OWNER/REPO (default Git origin)")
    parser.add_argument("--build-timeout", type=int, default=5400, metavar="SECONDS")
    parser.add_argument("--keyring", type=Path, help="trusted APT public keyring for gpgv")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true", help="allow network access and execute the selected operation")
    mode.add_argument("--dry-run", action="store_true", help="show an offline plan (default)")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--install-workflow", action="store_true", help="create the project workflow locally")
    action.add_argument("--resume", action="store_true", help="retry publication from verified local build outputs")
    action.add_argument("--health", action="store_true", help="show rollout state and opt-in reports as JSON")
    action.add_argument("--rollout", type=int, metavar="PERCENT", help="set candidate delivery from 0 to 100")
    action.add_argument("--rollback", action="store_true", help="restore the last baseline on all three platforms")
    action.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--threshold", type=int, default=0, help="rollback after 3–100 consecutive failed probes")
    parser.set_defaults(deploy_action=run)


def workflow(path):
    template = Path(__file__).with_name("deploy-workflow.yml").read_text(encoding="utf-8")
    return template.replace("__CAPILLARY_PROJECT__", path)


def install(project, dry_run):
    import cli
    root, path = multibuild.location(project)
    dest = cli.local(root, WORKFLOW)
    if dry_run:
        print("Would create", dest)
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("x", encoding="utf-8") as stream:
        stream.write(workflow(path))
    print(f"Created {dest}. Review it and restrict the capillary-signing environment and runner group.")


def manage(args, endpoint, scope):
    token = publish_hosts.secret("CAPILLARY_ADMIN_TOKEN")
    result = publish_hosts.request(endpoint.netloc, "POST", "/v1/admin/deploy/health", token, data=scope)
    if not args.health:
        change = dict(scope, expected=result["expected"], action="rollback" if args.rollback else "set")
        if not args.rollback:
            change.update(percent=args.rollout, threshold=args.threshold)
        result = publish_hosts.request(endpoint.netloc, "POST", "/v1/admin/deploy/rollout", token, data=change)
    print(json.dumps(result, indent=2))


def collect(folder, runs, config, channel, commit, ring):
    """Verify every target before making the first download public."""
    if (not isinstance(runs, dict) or runs.keys() != set(TARGETS)
            or any(type(n) is not int or not 0 < n < 2**53 for n in runs.values())
            or len(set(runs.values())) != len(TARGETS)):
        raise ValueError("Expected three distinct workflow runs.")
    builds, feeds, downloads = {}, {}, []
    for target, run_id in runs.items():
        source = folder / target
        if source.is_symlink() or not source.is_dir():
            raise ValueError(f"Missing {target} artifacts.")
        if target == "linux":
            receipt, files, feed = deploy_linux.verify(source, config, channel, commit, run_id, ring)
        else:
            receipt, files, feed = multibuild.verify(source, target, config, channel, None, commit, run_id)
        report = json.loads(receipt.read_bytes())
        builds[target] = dict(workflowRun=run_id, sha256=report["sha256"])
        feeds[target] = feed.read_bytes().decode("utf-8")
        downloads.extend((path, report["sha256"][path.name]) for path in files)
    return builds, feeds, downloads


def publish(host, payload, downloads):
    if len(json.dumps(payload).encode()) > 65536:
        raise ValueError("Deploy metadata exceeds 64 KiB.")
    for path, expected in downloads:
        current, _ = host.read(path.name)
        if current is None:
            host.write(path, None)
            current, _ = host.read(path.name)
        if current != expected:
            raise ValueError(f"Hosted download conflict: {path.name}. Use a new version.")
    result = publish_hosts.request(host.host, "POST", "/v1/deploy", host.token, data=payload)
    for target in TARGETS:
        row = result["feeds"][target]
        if (row["sha256"] != publishing.checksum(payload["feeds"][target])
                or row["workflowRun"] != payload["builds"][target]["workflowRun"]):
            raise ValueError("Unexpected deployment response. Check --health before retrying.")
    print("Published a candidate at 0%." if payload["expected"] else "Published the first live baseline.")
    print("Windows App Installer:", "https://" + host.host + host.prefix + payload["appId"] + ".appinstaller")
    for path, _ in downloads:
        if path.suffix != ".packages":
            print("https://" + host.host + host.prefix + quote(path.name))


def release(project, args, config, scope, directory):
    import cli
    if not args.keyring or not args.keyring.is_file() or not shutil.which("gpgv"):
        raise ValueError("Install gpgv and supply --keyring with the trusted APT public keyring.")
    root, path = multibuild.location(project)
    if multibuild.git(project, "status", "--porcelain", "--untracked-files=normal", "--", "."):
        raise ValueError("Commit project changes and ignore .capillary/ before deploying.")
    commit = multibuild.git(root, "rev-parse", "HEAD")
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Expected a full Git commit SHA.")
    if (not (root / WORKFLOW).is_file()
            or multibuild.git(root, "show", commit + ":" + WORKFLOW) != workflow(path).rstrip("\n")):
        raise ValueError("Review and commit the generated deploy workflow for this project first.")
    repo = multibuild.repository(root, args.repo)
    host = publish_hosts.Custom(directory)
    with cli.locked(project), tempfile.TemporaryDirectory() as tmp:
        if cli.config_for(multibuild.snapshot(root, path, commit, Path(tmp))) != config:
            raise ValueError("Committed configuration differs from the working copy.")
        dest = cli.local(project, f".capillary/deploy/{args.channel}/{commit}")
        context = dict(repo=repo, directory=directory, commit=commit, sdk=cli.VERSION)
        if not args.resume and dest.exists():
            raise ValueError("Builds already saved. Check --health, then use --resume if upload failed.")
        check = publish_hosts.request(host.host, "POST", "/v1/deploy/preflight", host.token, data=scope)
        if not isinstance(check, dict) or not isinstance(check.get("expected"), dict):
            raise ValueError("Expected a Capillary Deploy origin.")
        context["expected"] = check["expected"]
        if args.resume:
            data = json.loads(cli.local(dest, "runs.json").read_bytes())
            if not isinstance(data, dict) or data.get("context") != context or "runs" not in data:
                raise ValueError("Deployment destination, SDK or rollout changed. Review the release.")
            runs = data["runs"]
            builds, feeds, downloads = collect(dest, runs, config, args.channel, commit, args.keyring)
        else:
            branch = multibuild.api(repo)["default_branch"]
            if multibuild.api(repo, "/branches/" + quote(branch, safe=""))["commit"]["sha"] != commit:
                raise ValueError("Push the exact reviewed commit to the default branch before deploying.")
            options = dict(project=path, sdk=cli.VERSION, channel=args.channel)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=dest.parent) as staging:
                folder = Path(staging)
                runs = {target: multibuild.remote(repo, branch, commit, target, options, folder,
                                                   args.build_timeout, workflow=WORKFLOW) for target in TARGETS}
                builds, feeds, downloads = collect(folder, runs, config, args.channel, commit, args.keyring)
                (folder / "runs.json").write_text(json.dumps(dict(context=context, runs=runs)), encoding="utf-8")
                for archive in folder.glob("*.zip"):
                    archive.unlink()
                folder.rename(dest)
                downloads = [(dest / p.relative_to(folder), digest) for p, digest in downloads]
        print(f"Verified {commit} in {dest}")
        publish(host, dict(scope, sourceCommit=commit, expected=context["expected"], builds=builds, feeds=feeds),
                downloads)


def run(args):
    import cli
    if args.worker:
        if args.dry_run or cli.SYSTEM != "linux":
            raise ValueError("Expected a Linux signing worker.")
        return multibuild.worker(args, linux_builder=deploy_linux.build)
    project = args.project.resolve()
    config = cli.config_for(project)
    if args.install_workflow:
        return install(project, args.dry_run)
    if args.rollout is not None and not 0 <= args.rollout <= 100:
        raise ValueError("Use --rollout between 0 and 100.")
    if args.threshold and (not args.rollout or not 3 <= args.threshold <= 100):
        raise ValueError("Use --threshold 3–100 with a positive --rollout.")
    if args.build_timeout <= 0:
        raise ValueError("--build-timeout must be positive.")
    if args.repo:
        multibuild.repository(project, args.repo)
    if args.url:
        updates.validate({"url": args.url})
        path = urlsplit(args.url).path.rstrip("/")
        if not re.fullmatch(r"/releases(?:/[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,99})+", path):
            raise ValueError("Use a dedicated HTTPS directory under /releases/.")
    settings = config.get("updates", {})
    if args.url and settings and settings["url"].rstrip("/") != args.url.rstrip("/"):
        raise ValueError("--url must match the project's configured update directory.")
    admin = args.health or args.rollback or args.rollout is not None
    if not args.apply:
        print(f"Offline plan for {config['id']} {config['version']} ({args.channel})")
        if admin:
            print("Read health" if args.health else "Roll back" if args.rollback else f"Roll out to {args.rollout}%")
        else:
            print("Remote macOS signing + notarization, Windows signing and Linux amd64 APT signing.")
            print("Verify all downloads. First publication is live. Later versions start at 0%.")
        if settings:
            print("Destination:", updates.channel_url(config, args.channel))
        if not settings.get("macPublicKey"):
            print("Configure updates on the signing Mac before deployment.")
        print("No network, signing or publishing. Supply --url and --apply to execute.")
        return
    if not args.url or not settings or (not admin and not settings.get("macPublicKey")):
        raise ValueError("Configure updates on the signing Mac and explicitly supply --url.")
    updates.windows_identity(config, "")
    directory = updates.channel_url(config, args.channel)
    endpoint = urlsplit(directory)
    if len(endpoint.path) > 250:
        raise ValueError("Shorten the deployment directory to 250 characters.")
    scope = dict(appId=config["id"], version=config["version"], channel=args.channel, directory=endpoint.path)
    if admin:
        return manage(args, endpoint, scope)
    release(project, args, config, scope, directory)
