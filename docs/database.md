# Databases

Capillary can run a reviewed set of SQL statements against SQLite, PostgreSQL or MySQL. Each project selects one driver. The optional helper has its own database and permission model, separate from the built-in [SQLite service](renderer.md). Existing apps need no changes.

The CLI works on macOS, Windows and Linux. Bundling the helper with a desktop app requires the [macOS](services-mac.md) or [Windows](services-windows.md) process service. Install Go 1.26 or newer on the build machine for database connections and helper builds. Go downloads pinned modules on the first build. The packaged app needs neither Go nor Python.

## Try SQLite

From a Capillary project, run the following commands. The directory override isolates this exercise from other installations of the same app.

```sh
export CAPILLARY_DATABASE_DIR="$(mktemp -d)"
capillary db init --driver sqlite
capillary db new create_notes
```

Put this SQL in `db/migrations/000001_create_notes.sql`.

```sql
CREATE TABLE notes (title VARCHAR(120) NOT NULL UNIQUE);
```

Replace the generated ping example in `db/database.json` with these statements.

```json
{
  "driver": "sqlite",
  "pool": { "maxOpen": 1, "maxIdle": 1 },
  "statements": {
    "add": { "kind": "exec", "sql": "INSERT INTO notes (title) VALUES (?)" },
    "list": { "kind": "query", "sql": "SELECT title FROM notes ORDER BY title LIMIT 50" }
  }
}
```

```sh
capillary db inspect --json
capillary db status
capillary db migrate
echo '{"atomic":true,"operations":[{"name":"add","args":["Read chapter 1"]},{"name":"list"}]}' | capillary db run
```

The first result reports one affected row. The second contains the saved note. Run `capillary db status` again to see the applied migration. Unset `CAPILLARY_DATABASE_DIR` when finished with the temporary database.

Every subcommand accepts a project path after any required arguments, e.g. `capillary db new add_index ./Notes`. Use `--json` for machine-readable output. The `init`, `new` and `inspect` commands work offline without Go. The Python function `database.report(project)` in [tools/database.py](../tools/database.py) returns the same metadata as `db inspect --json`. It returns `{"configured":false}` when the project has no configuration. It never connects or includes SQL, row data or credentials.

## Storage and server connections

The default directory is the platform's user configuration directory followed by `Capillary/<app-id>/database`. On macOS this starts under `~/Library/Application Support`, on Windows under `%AppData%`, and on Linux under `$XDG_CONFIG_HOME` or `~/.config`. SQLite uses `app.sqlite` there. Projects sharing an app ID share this default location. Use distinct development IDs or an absolute `CAPILLARY_DATABASE_DIR` for tests.

To use a server, start with `capillary db init --driver postgres` or `capillary db init --driver mysql`. Write SQL in the chosen dialect. Choose a dedicated database or schema and a least-privileged login. Provision the connection string separately from the application.

| Driver | Parameter syntax | Private file | Example format |
| --- | --- | --- | --- |
| SQLite | `?` | None | Local file managed by the helper |
| PostgreSQL via pgx | `$1`, `$2` | `postgres.dsn` | `postgres://USER:PASSWORD@HOST:5432/DB?sslmode=verify-full` |
| MySQL | `?` | `mysql.dsn` | `USER:PASSWORD@tcp(HOST:3306)/DB?tls=true` |

Set `CAPILLARY_DATABASE_DSN` in the trusted CLI environment or provision one private file in the database directory. The environment takes precedence when present. **The macOS process service strips environment overrides**, so a packaged server-backed Mac app needs the private file at the default location. Secure the file with mode `0600` on Unix or a current-user ACL on Windows. It contains a plaintext connection string. Avoid distributing shared server credentials to desktop users. For untrusted devices, use an authenticated application service.

Use a separate migration login for `capillary db migrate`. Before deploying a server-backed app, apply the schema from a trusted machine. The renderer cannot submit migrations, SQL, credentials, paths or connection targets. Treat project SQL as executable code. Never run unreviewed projects against a privileged database.

## Migration rules

Commit the configuration and numbered UTF-8 SQL files. Each filename begins with six digits and a lowercase name such as `000002_title_index.sql`. Use one statement per file or put `-- capillary:next` alone on its own line between statements. This preserves semicolons in SQL strings and routines. Leave transaction control to the migrator. Avoid DDL that cannot run in a transaction on PostgreSQL or SQLite.

The `capillary_migrations` ledger records filenames, SHA-256 checksums, completion times and a dirty flag. CLI builds normalize line endings to LF. Applied filenames and checksums must match the beginning of the current sequence. Restore deleted or edited files and add a new forward migration for changes. Back up data before upgrading.

- SQLite uses an immediate transaction. PostgreSQL acquires a transaction-scoped advisory lock. Each applies the full pending sequence atomically.
- MySQL uses a session lock and records each migration as dirty before execution because DDL can implicitly commit. Keep autocommit enabled. A failure stops further migrations. Check `db status` and inspect the dirty ledger row with an administrator. Restore the pre-migration backup or reconcile the actual schema and data with the intended script before marking that row clean. Never blindly replay a partially committed script.

The bundled SQLite helper checks history before running named operations and applies pending migrations on first use. Keep local migrations small enough for the process deadline. CLI `db run` and server-backed apps leave migration timing to the operator.

## Use the helper in an app

```sh
capillary db build
capillary add process --executable capillary-db
cp .capillary/database/database.js web/database.js
```

Adapt the copy destination to your frontend. Add `.Process` only to trusted Blood windows that need this access. Import the copied ES module from the local page.

```js
import { run, batch } from "./database.js";

const { rows } = await run("list");
const [write, updated] = await batch([
  { name: "add", args: ["Finish chapter 1"] },
  { name: "list" }
], { atomic: true });
```

The client calls `capillary.process.run("capillary-db", { operations, atomic })` and throws on an error. Every window with the process grant can invoke **all** configured statements. Use bound parameters and enforce authorization at the database or service. Never offer a statement that interprets a parameter as executable SQL. Keep credentials out of SQL, migrations and frontend files. The helper embeds the reviewed project configuration and migrations. Rebuild after edits.

For a [signed release](signing.md), include `--helper .capillary/database/capillary-db` on macOS or `--helper .capillary/database/capillary-db.exe` on Windows. Build on the target platform. Ordinary development builds do not copy this helper automatically. For a local test, pipe the same JSON batch into the generated executable without arguments. The CLI `db run` also accepts batches on stdin.

## Pooling and limits

Each helper process opens one Go `database/sql` pool for the batch and closes it before exit. Separate process calls have independent pools. Group related operations in a single batch to reuse connections. A trusted long-lived Go host can import [the data module](../data/database.go), register its driver, call `data.Open(config, source)` once, share the returned database across calls to `Run`, monitor `Stats()` and call `Close()` at shutdown.

- `maxOpen` accepts 1–64 and `maxIdle` accepts 0 through `maxOpen`. The idle timeout is five minutes and the lifetime is 30 minutes. SQLite defaults to one connection with foreign keys enabled.
- Operations execute in order. By default, successful writes survive a later failure. Use `atomic: true` for one transaction on transactional tables. Use only transactional statements in that mode.
- Requests accept 1–64 operations with up to 128 scalar arguments each. Query results use column names as keys. Use distinct aliases and page results below 1,000 rows per query and 900 KiB of encoded rows per batch. Encode binary data as text in SQL. Integers outside JavaScript's safe range return as strings.
- The native service limits each direction to 1 MiB including framing and imposes a five-second deadline. App queries use a four-second context. CLI operations have a two-minute database deadline. For an interrupted write, verify its outcome before retrying.

## Verification

```sh
(cd data && go test ./... && go vet ./...)
python3 tests/database_test.py
CAPILLARY_DB_DOCKER=1 python3 tests/database_test.py
```

The optional Docker run requires local `postgres:18-alpine` and `mysql:8.4` images and a local Docker socket. It creates disposable containers on random loopback ports with generated credentials and removes them after the tests. The SQLite checks use a temporary directory. Node, when available, runs the ES module against the compiled helper.
