"""CLI, renderer and disposable database checks. Set CAPILLARY_DB_DOCKER=1 for local Docker."""
import json
from contextlib import closing
import os
from pathlib import Path
import secrets
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import database


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="capillary database ")
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name).resolve()
        self.storage = self.project / "isolated data"
        self.env = dict(os.environ, CAPILLARY_DATABASE_DIR=str(self.storage), CAPILLARY_DATABASE_DSN="")
        self.config = self.project / "db/database.json"
        self.manifest = self.project / "capillary.json"
        self.manifest.write_text(json.dumps({"name": "Test", "id": "test.capillary.data", "version": "0.1.0"}))

    def cli(self, *args, request=None, fails=False):
        proc = subprocess.run([sys.executable, ROOT / "capillary", "db", *args, "--json"],
                              cwd=self.project, env=self.env, capture_output=True, timeout=180,
                              input=json.dumps(request).encode() if request else b"")
        if fails:
            self.assertEqual(proc.returncode, 1, proc.stdout)
            self.assertNotIn(b"Traceback", proc.stderr)
            return proc.stderr.decode()
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return json.loads(proc.stdout)

    def init(self, driver="sqlite"):
        self.cli("init", "--driver", driver)
        config = json.loads(self.config.read_text())
        bind = "$1" if driver == "postgres" else "?"
        config["statements"].update({
            "add": {"kind": "exec", "sql": f"INSERT INTO notes (title) VALUES ({bind})"},
            "list": {"kind": "query", "sql": "SELECT title FROM notes ORDER BY title"},
        })
        self.config.write_text(json.dumps(config))
        first = Path(self.cli("new", "create_notes")["path"])
        first.write_text("CREATE TABLE notes (title VARCHAR(120) NOT NULL UNIQUE);\n"
                         "-- capillary:next\nCREATE TABLE logs (id INTEGER);\n")
        return first

    def test_offline(self):
        self.assertEqual(self.cli("inspect"), {"configured": False})
        original = self.manifest.read_bytes()
        first = self.init()
        self.assertEqual(first.name, "000001_create_notes.sql")
        info = database.report(self.project)
        self.assertEqual(info, self.cli("inspect"))
        self.assertEqual(info["statements"], ["add", "list", "ping"])
        self.assertEqual(info["migrations"], [first.name])
        self.assertFalse(self.storage.exists())
        self.assertEqual(original, self.manifest.read_bytes())
        self.cli("init", fails=True)
        self.cli("new", "../escape", fails=True)
        second = Path(self.cli("new", "update_notes")["path"])
        self.assertEqual(second.name, "000002_update_notes.sql")
        self.cli("build", fails=True)
        config = json.loads(self.config.read_text())
        for change in ({"dsn": "forbidden"}, {"pool": {"maxOpen": 1, "maxIdle": 2}},
                       {"statements": {"invalid": {"sql": "SELECT 1"}}}):
            self.config.write_text(json.dumps({**config, **change}))
            self.cli("inspect", fails=True)
        self.config.write_text(json.dumps(config))
        second.rename(second.with_name("000001_duplicate.sql"))
        self.cli("inspect", fails=True)

    @unittest.skipIf(os.name == "nt", "Creating symlinks may require privileges")
    def test_no_external_sql(self):
        first = self.init()
        first.unlink()
        first.symlink_to(self.manifest)
        self.assertIn("link", self.cli("inspect", fails=True))

    def exercise(self, driver):
        first = self.init(driver)
        self.assertEqual(self.cli("status")["pending"], [first.name])
        if driver == "sqlite":
            self.assertFalse(self.storage.exists())
        self.assertEqual(self.cli("migrate")["applied"], [first.name])
        self.assertEqual(self.cli("migrate")["pending"], [])
        literal = "O'Brien'); DROP TABLE notes; --"
        add = {"name": "add", "args": [literal]}
        read = {"name": "list"}
        result = self.cli("run", request={"operations": [add, read]})
        self.assertEqual(result["results"], [{"affected": 1}, {"rows": [{"title": literal}]}])
        self.cli("run", request={"atomic": True, "operations": [
            {"name": "add", "args": ["rollback"]}, add]}, fails=True)
        self.assertEqual(self.cli("run", request={"operations": [read]})["results"], result["results"][1:])
        old = first.read_bytes()
        first.write_bytes(old + b"-- changed\n")
        self.assertIn("diverged", self.cli("migrate", fails=True))
        first.write_bytes(old)
        second = Path(self.cli("new", "broken")["path"])
        second.write_text("CREATE TABLE partial_changes (id INTEGER);\n-- capillary:next\nINVALID SQL")
        self.assertIn("statement 2", self.cli("migrate", fails=True))
        if driver == "mysql":
            self.assertIn("dirty", self.cli("status", fails=True))
            self.assertIn("dirty", self.cli("migrate", fails=True))
        else:
            self.assertEqual(self.cli("status")["pending"], [second.name])
            second.write_text("CREATE TABLE partial_changes (id INTEGER);")
            self.assertEqual(self.cli("migrate")["applied"], [first.name, second.name])

    @unittest.skipUnless(shutil.which("go"), "optional Go toolkit")
    def test_sqlite(self):
        self.exercise("sqlite")
        with closing(sqlite3.connect(self.storage / "app.sqlite")) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM capillary_migrations WHERE dirty=0").fetchone(), (2,))

    @unittest.skipUnless(shutil.which("go"), "optional Go toolkit")
    def test_app(self):
        self.init()
        output = self.cli("build")
        helper = Path(output["helper"])
        shutil.rmtree(self.config.parent)

        def call(request):
            return json.loads(subprocess.check_output([helper], input=json.dumps(request).encode(),
                                                      cwd=self.project, env=self.env, timeout=6))

        ping = {"operations": [{"name": "ping"}]}
        for attack in ({"sql": "SELECT 1"}, {**ping, "driver": "mysql"}, {**ping, "action": "migrate"},
                       {**ping, "dsn": "untrusted"}, {"operations": [{"name": "DROP TABLE notes"}]},
                       {"operations": [{"name": "ping", "args": [{}]}]}, {"operations": [{"name": "ping"}] * 65}):
            self.assertIn("error", call(attack))
        self.assertFalse(self.storage.exists())
        self.assertEqual(call({"operations": [{"name": "add", "args": ["hello"]}]}), {"results": [{"affected": 1}]})
        self.assertEqual(call({"operations": [{"name": "list"}]})["results"][0]["rows"], [{"title": "hello"}])
        if shutil.which("node"):
            shutil.copyfile(output["client"], self.project / "client.mjs")
            subprocess.run(["node", "--input-type=module", "-e", """
                import {run, batch} from './client.mjs';
                import {execFileSync} from 'node:child_process';
                import assert from 'node:assert/strict';
                globalThis.capillary = {process:{run:async (name, body) => {
                  assert.equal(name, 'capillary-db');
                  return JSON.parse(execFileSync(process.argv[1], [], {input:JSON.stringify(body)}));
                }}};
                assert.deepEqual(await run('ping'), {rows:[{ok:1}]});
                assert.deepEqual(await batch([{name:'list'}]), [{rows:[{title:'hello'}]}]);
                await assert.rejects(run('missing'));
            """, helper], cwd=self.project, env=self.env, check=True, timeout=15)

    @unittest.skipUnless(os.environ.get("CAPILLARY_DB_DOCKER") == "1", "opt-in local Docker")
    def test_servers(self):
        def docker(*args):
            return subprocess.check_output(["docker", *args], text=True, timeout=60).strip()

        endpoint = os.environ.get("DOCKER_HOST") or docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
        self.assertTrue(endpoint.startswith(("unix://", "npipe://")), "use a local Docker socket")
        for driver, image, port in (("postgres", "postgres:18-alpine", 5432), ("mysql", "mysql:8.4", 3306)):
            with self.subTest(driver=driver):
                password = secrets.token_hex(16)
                settings = (["-e", f"POSTGRES_PASSWORD={password}"] if driver == "postgres" else
                            ["-e", "MYSQL_DATABASE=notes", "-e", "MYSQL_USER=notes", "-e", f"MYSQL_PASSWORD={password}",
                             "-e", "MYSQL_RANDOM_ROOT_PASSWORD=yes"])
                container = docker("run", "--rm", "--pull=never", "-d", "-p", f"127.0.0.1::{port}", *settings, image)
                try:
                    mapped = docker("port", container, f"{port}/tcp").split(":")[-1]
                    dsn = (f"postgres://postgres:{password}@127.0.0.1:{mapped}/postgres?sslmode=disable"
                           if driver == "postgres" else f"notes:{password}@tcp(127.0.0.1:{mapped})/notes")
                    self.storage.mkdir(exist_ok=True)
                    connection = self.storage / f"{driver}.dsn"
                    connection.touch(mode=0o600)
                    connection.write_text(dsn)
                    ready = (["pg_isready", "-h", "127.0.0.1", "-U", "postgres"] if driver == "postgres" else
                             ["mysqladmin", "ping", "-h", "127.0.0.1", "--silent"])
                    for _ in range(120):
                        if not subprocess.call(["docker", "exec", container, *ready], stdout=subprocess.DEVNULL,
                                               stderr=subprocess.DEVNULL, timeout=5):
                            break
                        time.sleep(.5)
                    else:
                        self.fail(f"{driver} startup timed out")
                    self.exercise(driver)
                finally:
                    docker("rm", "-f", "-v", container)
                    shutil.rmtree(self.config.parent, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
