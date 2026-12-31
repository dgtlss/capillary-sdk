"""Offline project metadata and opt-in builds of the trusted database helper."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

SOURCE = Path(__file__).resolve().parents[1] / "data"
DRIVERS = ("sqlite", "postgres", "mysql")
SLUG = r"[a-z][a-z0-9_]{0,63}"
CONFIG = "db/database.json"


def commands(commands):
    db = commands.add_parser("db", help="configure, migrate and query an optional database")
    actions = db.add_subparsers(dest="db_command", required=True)
    for name, help_text in (
        ("init", "create a database configuration"),
        ("new", "create the next numbered migration"),
        ("inspect", "list configured statements and migrations offline"),
        ("status", "check applied and pending migrations"),
        ("migrate", "apply pending migrations"),
        ("build", "build the project-specific capillary-db helper and renderer client"),
        ("run", "run a batch of named statements from JSON on stdin"),
    ):
        parser = actions.add_parser(name, help=help_text)
        if name == "init":
            parser.add_argument("--driver", choices=DRIVERS, default="sqlite")
        if name == "new":
            parser.add_argument("name", help="lowercase migration name, e.g. create_notes")
        parser.add_argument("project", type=Path, nargs="?", default=Path.cwd())
        parser.add_argument("--json", action="store_true", help="print machine-readable JSON")
        parser.set_defaults(database_action=execute)


def _app_id(project):
    import cli

    app = cli.config_for(project)
    if app.get("frontend", "web").split("/")[0].casefold() == "db":
        raise cli.Problem("Keep db/ separate from the frontend.")
    return app["id"]


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate key in db/database.json.")
    return result


def _load(project):
    import cli

    app_id = _app_id(project)
    path = cli.local(project, CONFIG)
    if not path.is_file():
        raise cli.Problem("No db/database.json. Run capillary db init first.")
    config = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_unique)
    if (not isinstance(config, dict) or config.keys() != {"driver", "pool", "statements"}
            or config["driver"] not in DRIVERS):
        raise cli.Problem("Expected driver (sqlite, postgres or mysql), pool and statements in db/database.json.")
    pool = config["pool"]
    if (not isinstance(pool, dict) or pool.keys() != {"maxOpen", "maxIdle"}
            or any(type(v) is not int for v in pool.values())
            or not 1 <= pool["maxOpen"] <= 64 or not 0 <= pool["maxIdle"] <= pool["maxOpen"]):
        raise cli.Problem("Use pool.maxOpen between 1 and 64 and pool.maxIdle between 0 and maxOpen.")
    statements = config["statements"]
    if not isinstance(statements, dict):
        raise cli.Problem("Expected a statements object.")
    for name, item in statements.items():
        if (not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_.-]{0,63}", name) or not isinstance(item, dict)
                or item.keys() != {"kind", "sql"} or item["kind"] not in ("query", "exec")
                or not isinstance(item["sql"], str) or not item["sql"].strip() or "\0" in item["sql"]):
            raise cli.Problem("Each named statement needs kind (query or exec) and SQL text.")
    migrations = []
    directory = cli.local(project, "db/migrations")
    for file in sorted(directory.iterdir()) if directory.exists() else []:
        if file.name.startswith("."):
            continue
        if (not re.fullmatch(rf"[0-9]{{6}}_{SLUG}\.sql", file.name)
                or not cli.local(project, "db/migrations/" + file.name).is_file()):
            raise cli.Problem(f"Expected a migration like 000001_create_notes.sql. Check {file.name}.")
        if migrations and migrations[-1]["name"][:6] == file.name[:6]:
            raise cli.Problem(f"Duplicate migration number {file.name[:6]}.")
        migrations.append({"name": file.name, "sql": file.read_text(encoding="utf-8")})
    return dict(config, appID=app_id, migrations=migrations)


def _summary(config):
    return {"configured": True, "driver": config["driver"], "pool": config["pool"],
            "statements": sorted(config["statements"]), "migrations": [m["name"] for m in config["migrations"]]}


def report(project):
    """Return Studio-safe metadata. Never open a database, read a DSN or run a build."""
    import cli

    project = Path(project).resolve()
    return _summary(_load(project)) if cli.local(project, CONFIG).exists() else {"configured": False}


def _build(config, work):
    import cli

    if not shutil.which("go"):
        raise cli.Problem("Install Go 1.26 or newer to build or use capillary-db.")
    # Build only trusted SDK sources. The project supplies inert, embedded JSON.
    for folder in ("", "cmd"):
        (work / folder).mkdir(exist_ok=True)
        for source in (SOURCE / folder).glob("*.go"):
            if not source.name.endswith("_test.go"):
                shutil.copyfile(source, work / folder / source.name)
    for name in ("go.mod", "go.sum"):
        shutil.copyfile(SOURCE / name, work / name)
    (work / "cmd/project.json").write_text(json.dumps(config), encoding="utf-8")
    binary = work / ("capillary-db.exe" if os.name == "nt" else "capillary-db")
    cli.run("go", "build", "-mod=readonly", "-buildvcs=false", "-trimpath", "-ldflags=-s -w",
            "-tags", "capillary_" + config["driver"],
            "-o", binary, "./cmd", cwd=work, env=dict(os.environ, GOWORK="off", CGO_ENABLED="0"))
    return binary


def _perform(args, project, output):
    import cli

    action = args.db_command
    if action == "init":
        _app_id(project)
        path = cli.local(project, CONFIG)
        if path.exists():
            raise cli.Problem("db/database.json already exists.")
        limit = 1 if args.driver == "sqlite" else 4
        spec = {"driver": args.driver, "pool": {"maxOpen": limit, "maxIdle": min(2, limit)},
                "statements": {"ping": {"kind": "query", "sql": "SELECT 1 AS ok"}}}
        cli.local(project, "db/migrations").mkdir(parents=True, exist_ok=True)
        with path.open("x", encoding="utf-8") as file:
            file.write(json.dumps(spec, indent=2) + "\n")
        return report(project)
    config = _load(project)
    if action == "new":
        migrations = config["migrations"]
        number = int(migrations[-1]["name"][:6]) + 1 if migrations else 1
        if not re.fullmatch(SLUG, args.name) or number > 999999:
            raise cli.Problem("Use a lowercase migration name like create_notes (up to 999999 migrations).")
        path = cli.local(project, f"db/migrations/{number:06}_{args.name}.sql")
        path.parent.mkdir(exist_ok=True)
        path.touch(exist_ok=False)
        return {"path": str(path)}
    if any(not m["sql"].strip() or "\0" in m["sql"] for m in config["migrations"]):
        raise cli.Problem("Fill in each migration with SQL before building or connecting.")
    with tempfile.TemporaryDirectory() as temp:
        binary = _build(config, Path(temp))
        if action == "build":
            target = cli.local(project, ".capillary/database")
            target.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(dir=output) as stage:
                for source in (binary, SOURCE / "database.js"):
                    dest = cli.local(project, ".capillary/database/" + source.name)
                    staged = Path(stage) / source.name
                    shutil.copy(source, staged)
                    staged.replace(dest)
            return {"helper": str(target / binary.name), "client": str(target / "database.js")}
        result = subprocess.run([binary, action], stdin=None if action == "run" else subprocess.DEVNULL,
                                stdout=subprocess.PIPE, timeout=130, check=True)
        response = json.loads(result.stdout)
        if "error" in response:
            raise cli.Problem(response["error"])
        return response if action == "run" else {**_summary(config), **response}


def execute(args):
    import cli

    project = args.project.resolve()
    if args.db_command == "inspect":
        response = report(project)
    else:
        with cli.locked(project) as output:
            response = _perform(args, project, output)
    if args.json or args.db_command == "run":
        print(json.dumps(response, indent=2, ensure_ascii=False))
    elif not response.get("configured", True):
        print("No database configured. Run capillary db init.")
    elif "path" in response:
        print(response["path"])
    elif "helper" in response:
        print(f"Helper {response['helper']}\nClient {response['client']}")
    else:
        print(f"{response['driver']} · {CONFIG} · {len(response['statements'])} named statements")
        for key in ("applied", "pending") if "applied" in response else ("migrations", "statements"):
            print(f"{key.capitalize()} ({len(response[key])})  {', '.join(response[key])}")
