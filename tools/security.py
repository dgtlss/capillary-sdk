"""Local developer security workflows. Only an explicit --inspect runs app code."""
import json
from pathlib import Path
import sys
import tempfile

import cli
import plugin_spec

LEVELS = ("critical", "high", "medium", "low", "info")
PROFILES = ("desktop", "connected", "sensitive")


def commands(commands):
    def target(parser):
        parser.add_argument("project", nargs="?", type=Path, default=Path.cwd())
        parser.set_defaults(security_action=execute)

    def output(parser):
        parser.add_argument("--output", type=Path, help="write the result to this file instead of stdout")

    for tool, help_text in (("warden", "evaluate desktop security policy and compare release inputs"),
                            ("owasp", "review desktop security evidence with OWASP Advisor")):
        actions = commands.add_parser(tool, help=help_text).add_subparsers(dest="operation", required=True)
        for action, help_text in (("audit", "print findings or JSON"), ("report", "generate a standalone HTML report")):
            parser = actions.add_parser(action, help=help_text)
            target(parser)
            output(parser)
            if action == "audit":
                parser.add_argument("--json", action="store_true")
            if tool == "warden":
                parser.add_argument("--profile", choices=("ci", "production"), default="ci")
                parser.add_argument("--fail-on", choices=LEVELS, default="high", help="minimum severity that fails the gate")
                parser.add_argument("--baseline", type=Path, help="previous Warden JSON for this app and profile")
                group = parser.add_mutually_exclusive_group()
                group.add_argument("--inspect", action="store_true", help="run trusted Blood configure() to inspect windows")
                group.add_argument("--inventory", type=Path, help="read a trusted capillary inspect --json export")
            else:
                parser.add_argument("--profile", choices=PROFILES, default="desktop")
                parser.add_argument("--warden", type=Path, help="link findings from a Warden JSON audit")
                parser.add_argument("--require-complete", action="store_true", help="also fail on unreviewed checks")
        if tool == "owasp":
            parser = actions.add_parser("review", help="record an assessment with evidence and expiry")
            parser.add_argument("check_id")
            target(parser)
            parser.add_argument("--profile", choices=PROFILES, default="desktop")
            parser.add_argument("--status", choices=("verified", "failed", "na"), required=True)
            for key in ("owner", "evidence", "expires"):
                parser.add_argument("--" + key, required=True)
        else:
            parser = actions.add_parser("workflow", help="print an offline GitHub Actions policy check for your repo")
            output(parser)
            parser.set_defaults(security_action=execute)
    parser = commands.add_parser("sbom", help="export a CycloneDX 1.6 source inventory")
    target(parser)
    output(parser)


def _load(path):
    if path is None:
        return None
    if cli.linked(path) or not path.is_file() or path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError("Expected a regular JSON file up to 16 MiB.")
    data = plugin_spec.parse(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Expected a JSON object.")
    return data


def _write(path, text):
    if not path:
        sys.stdout.write(text)
        return
    # Reports can contain private review notes. Replace files atomically with
    # a fresh private inode and never follow a destination symlink.
    path.parent.mkdir(parents=True, exist_ok=True)
    if cli.linked(path) or (path.exists() and not path.is_file()):
        raise ValueError("Expected a regular output path.")
    with tempfile.TemporaryDirectory(dir=path.parent) as temp:
        result = Path(temp) / "output"
        result.write_text(text, encoding="utf-8")
        result.chmod(0o600)
        result.replace(path)


def _audit(project, profile, spec, baseline, threshold):
    import warden
    result = warden.audit(project, profile=profile, spec=spec, baseline=baseline)
    blocking = LEVELS[:LEVELS.index(threshold) + 1]
    result["compared"] = baseline is not None
    result["failOn"] = threshold
    result["passed"] = not any(row["severity"] in blocking for row in result["findings"])
    return result


def snapshot(project, spec=None, baseline=None, profile="desktop"):
    """Shared Studio policy. A view refresh never implicitly invokes the inspector."""
    import advisor
    result = _audit(project, "production", spec, baseline, "high")
    return {"warden": result, "advisor": advisor.review(project, profile=profile, warden=result)}


def execute(args):
    if args.command == "warden" and args.operation == "workflow":
        template = Path(__file__).with_name("security-workflow.yml").read_text(encoding="utf-8")
        content = template.replace("SDK_VERSION", cli.VERSION)
        if args.output and (args.output.exists() or cli.linked(args.output)):
            raise ValueError("Choose a new workflow path or omit --output to review the YAML.")
        _write(args.output, content)
        return
    project = args.project.resolve()
    if args.command == "sbom":
        import sbom
        _write(args.output, json.dumps(sbom.inventory(project), indent=2) + "\n")
        return
    if args.command == "owasp":
        import advisor
        if args.operation == "review":
            advisor.record(project, profile=args.profile, check_id=args.check_id, status=args.status,
                           owner=args.owner, evidence=args.evidence, expires=args.expires)
            print(f"Recorded {args.check_id} for {args.profile}.")
            return
        result = advisor.review(project, profile=args.profile, warden=_load(args.warden))
        fail = {"failed", "expired"}
        if args.require_complete:
            fail.add("unknown")
        result["passed"] = not any(check["status"] in fail for check in result["checks"])
    else:
        spec = _load(args.inventory)
        if args.inspect:
            spec = cli.inspect_config(project)
        result = _audit(project, args.profile, spec, _load(args.baseline), args.fail_on)
    import security_report
    if args.operation == "report":
        text = security_report.html(result)
    elif args.json:
        text = json.dumps(result, indent=2) + "\n"
    else:
        text = security_report.console(result)
    _write(args.output, text)
    return int(not result["passed"])
