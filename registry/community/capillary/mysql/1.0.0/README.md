# MySQL

The MySQL entry point re-exports the shared `@capillary/database` client. The helper built for your project selects the driver. Installing this plugin cannot change or verify that selection. One project uses one database. The desktop integration requires the Capillary web renderer on macOS or Windows.

## Settings and permissions

From the app directory, use your SDK launcher in place of `./capillary`. Review the plugin and its dependency before installing. For an existing database project, skip init and check the driver with `./capillary db inspect --json`.

```sh
./capillary add @capillary/mysql --trust
./capillary db init --driver mysql
./capillary add process --executable capillary-db
```

Grant `.Process` only to trusted windows in `src/main.blood`. The process command adds `capillary-db` to `services.process` in `capillary.json`. Every script with that permission can run every declared helper and all configured statements. The plugin grants no permissions.

For a new project, put this in `db/database.json`. Use `?` placeholders for bound values. Keep SQL and connection settings out of renderer code.

```json
{
  "driver": "mysql",
  "pool": {
    "maxOpen": 4,
    "maxIdle": 2
  },
  "statements": {
    "echo": {
      "kind": "query",
      "sql": "SELECT ? AS message"
    },
    "ping": {
      "kind": "query",
      "sql": "SELECT 1 AS ok"
    }
  }
}
```

Provision a private plaintext `mysql.dsn` with a least-privileged MySQL driver connection string using `tls=true`. Use `~/Library/Application Support/Capillary/<app-id>/database/` on macOS (mode 0600 on the file) or `%AppData%\Capillary\<app-id>\database` on Windows (current-user ACL). The macOS service strips environment overrides. Never ship shared credentials. Use an authenticated application service on untrusted devices.

Install Go 1.26+ on the build machine and run `./capillary db build` after reviewing or changing the SQL. Run any `./capillary db migrate` step separately on a trusted machine before use. The plugin replaces the generated renderer client. It still requires the generated executable beside the app executable. Ordinary builds omit it. For a signed release, pass `--helper .capillary/database/capillary-db` to `./capillary release` (append `.exe` on Windows). See the [database guide](https://github.com/dgtlss/capillary-sdk/blob/v1.2.0/docs/database.md).

## Usage

From a module at the web root after rebuilding the app, call named statements.

```js
import { run, batch } from "./capillary-plugins/@capillary/mysql/index.js";

const result = await run("echo", "hello");
if ("rows" in result) console.log(result.rows[0].message);
const [first, second] = await batch([
  { name: "ping" },
  { name: "echo", args: ["ready"] }
], { atomic: true });
```

Queries return `{ rows }` and exec statements return `{ affected }`. A batch runs 1–64 statements in order with up to 128 scalar values each. Pass large integers as strings. Use `atomic: true` for a transaction with transactional tables such as InnoDB. Avoid DDL that implicitly commits. By default earlier writes can survive later failures.

The helper limits queries to 1,000 rows, encoded rows to 900 KiB per batch and app operations to four seconds. Keep requests below the 1 MiB bridge limit including framing. Errors reject the promise. Check the outcome of interrupted writes before retrying.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` from this directory on Node 22. On newer Node versions that removed the flag, use `node tests/test.mjs`. The shared client has separate bridge tests in `@capillary/database`.
