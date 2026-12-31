"""One publisher transaction for a coordinated release, one admin transaction for its rollout."""
import io
import re

import store
from store import require


FIELDS = {"appId", "channel", "directory", "version"}


def paths(data):
    require(FIELDS <= data.keys())
    app = store.check_app(data["appId"])
    directory, channel = data["directory"], data["channel"]
    require(isinstance(directory, str) and len(directory) <= 250 and re.fullmatch(
        r"/releases(?:/[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,99})+", directory))
    require(channel in ("stable", "beta", "nightly") and
            (channel == "stable" or directory.endswith("/" + channel)))
    require(isinstance(data["version"], str) and re.fullmatch(r"[0-9]{1,5}(?:\.[0-9]{1,5}){2}", data["version"]))
    return {target: directory + "/" + name for target, name in (
        ("macos", app + ".xml"), ("windows", app + ".appinstaller"), ("linux", "InRelease"))}


def status(db, data):
    rows = {}
    for target, path in paths(data).items():
        row = db.execute("""SELECT f.path,f.sha256,f.paused,r.revision,r.baseline,r.candidate,r.status,
                          r.percent,r.threshold,r.failures,r.sequence,b.version,b.workflowRun,b.sourceCommit
                          FROM files f JOIN rollouts r ON f.path=r.path
                          LEFT JOIN builds b ON b.feed=f.path AND b.sha256=f.sha256 AND b.app=? AND b.channel=?
                          WHERE f.path=? ORDER BY b.registered DESC LIMIT 1""",
                         (data["appId"], data["channel"], path)).fetchone()
        if row:
            rows[target] = dict(row)
    return rows


def revisions(rows):
    return {target: row["revision"] for target, row in rows.items()}


def preflight(db, data):
    require(data.keys() == FIELDS)
    rows = status(db, data)
    require(not rows or (len(rows) == 3 and len({row["version"] for row in rows.values()}) == 1
            and all(row["version"] and not row["paused"] and
            (row["status"] != "active" or row["percent"] == 100) for row in rows.values())),
            409, "Choose a dedicated directory and resolve existing rollouts first.")
    # Never reuse a previously deployed version even after rolling back its feed.
    version = tuple(map(int, data["version"].split(".")))
    versions = db.execute("SELECT version FROM builds WHERE feed=?", (paths(data)["linux"],))
    require(all(version > tuple(map(int, prior[0].split("."))) for prior in versions),
            409, "Use a newer version.")
    return {"expected": revisions(rows)}


def publish(db, root, data):
    require(data.keys() == FIELDS | {"builds", "feeds", "sourceCommit", "expected"})
    scope = {k: data[k] for k in FIELDS}
    targets = paths(scope)
    require(all(isinstance(data[k], dict) and data[k].keys() == targets.keys() for k in ("builds", "feeds")))
    with store.write(db):
        require(data["expected"] == preflight(db, scope)["expected"], 409, "Release changed during build.")
        current = status(db, scope)
        for target, path in targets.items():
            build, text = data["builds"][target], data["feeds"][target]
            require(isinstance(build, dict) and build.keys() == {"workflowRun", "sha256"})
            require(isinstance(text, str) and text and not re.search(r"[\ud800-\udfff]", text))
            body = text.encode()
            previous = current.get(target, {}).get("sha256")
            digest = store.upload(db, root, path, io.BytesIO(body), len(body), previous, rollouts=True, cloud=True)
            require(digest != previous, 409, "Feed unchanged.")
            store.register_build(db, dict(scope, sourceCommit=data["sourceCommit"], platform=target, **build),
                                 deploy=True)
        return {"feeds": status(db, scope)}


def health(db, data, server):
    require(data.keys() == FIELDS)
    feeds = status(db, data)
    app, version = data["appId"], data["version"]
    crashes = [dict(row) for row in db.execute("""SELECT platform,cause,sum(reports) AS reports
               FROM crashes WHERE app=? AND (version=? OR (platform='windows' AND version=?||'.0'))
               AND received>=date('now','-29 days')
               GROUP BY platform,cause ORDER BY reports DESC""", (app, version, version))] if server.crashes else None
    adoption = [dict(row) for row in db.execute("""SELECT platform,sum(reports) AS reports
                FROM adoption WHERE app=? AND version=? AND channel=? AND day>=date('now','-29 days')
                GROUP BY platform""", (app, version, data["channel"]))] if server.adoption else None
    return dict(data, feeds=feeds, expected=revisions(feeds), crashes=crashes, adoption=adoption,
                monitor=bool(server.health))


def adjust(db, root, data, monitor):
    action = data.get("action")
    require(action in ("set", "rollback"))
    options = {"percent", "threshold"} if action == "set" else set()
    require(data.keys() == FIELDS | {"action", "expected"} | options)
    with store.write(db):
        rows = status(db, data)
        require(len(rows) == 3 and revisions(rows) == data["expected"], 409, "Feed changed.")
        for row in rows.values():
            if action == "rollback" and row["status"] in ("rolledBack", "autoRolledBack"):
                # A separate monitor may have restored this platform already.
                prior = db.execute("""SELECT 1 FROM builds WHERE feed=? AND sha256=? AND app=?
                                      AND version=? AND channel=?""",
                                   (row["path"], row["candidate"], data["appId"], data["version"],
                                    data["channel"])).fetchone()
                require(prior, 409, "Wrong rollback candidate.")
                continue
            require(row["version"] == data["version"], 409, "Wrong release version.")
            request = {k: row[k] for k in ("path", "sha256", "revision")}
            request.update({k: data[k] for k in options})
            store.rollout(db, root, dict(request, action=action), health=monitor, cloud=True)
        return {"feeds": status(db, data)}
