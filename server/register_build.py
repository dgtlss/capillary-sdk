"""Register a published remote build from a trusted coordinator's multibuild receipt."""
import argparse
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import publishing
import publish_hosts
import updates


def register(destination, receipt):
    # Only the explicit command-line destination may receive the publisher token.
    updates.validate({"url": destination})
    endpoint = urlsplit(destination)
    if not endpoint.path.startswith("/releases/"):
        raise ValueError("Choose an HTTPS destination under /releases/.")
    if receipt.is_symlink() or not receipt.is_file() or receipt.stat().st_size > 65536:
        raise ValueError("Expected a regular receipt file up to 64 KiB.")
    report = json.loads(receipt.read_text(encoding="utf-8-sig"))
    if not (isinstance(report, dict) and all(isinstance(report.get(k), str)
            for k in ("id", "name", "version", "sourceCommit", "channel"))
            and re.fullmatch("[a-f0-9]{40}", report["sourceCommit"])
            and type(report.get("workflowRun")) is int and 0 < report["workflowRun"] < 2**53):
        raise ValueError("Expected a remote multibuild receipt with sourceCommit and workflowRun.")
    config = {key: report[key] for key in ("id", "name", "version")}
    config["updates"] = {"url": destination}
    channel = report["channel"]
    directory = updates.channel_url(config, channel)
    publishing.validate_receipt(report, config, channel)
    data = {key: report[key] for key in ("version", "channel", "platform", "sourceCommit", "workflowRun", "sha256")}
    data.update(appId=report["id"], directory=urlsplit(directory).path)
    result = publish_hosts.request(endpoint.netloc, "POST", "/v1/builds",
                                   publish_hosts.secret("CAPILLARY_PUBLISH_TOKEN"), data=data)
    if result != {"registered": True}:
        raise ValueError("The origin did not confirm registration.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--destination", required=True, help="trusted HTTPS base used with --provider custom")
    parser.add_argument("--receipt", type=Path, required=True)
    args = parser.parse_args()
    try:
        register(args.destination, args.receipt)
        print("Remote build recorded.")
    except (OSError, ValueError, RecursionError) as error:
        parser.error(str(error))
