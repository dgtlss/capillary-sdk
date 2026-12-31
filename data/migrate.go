package data

import (
	"context"
	"crypto/sha256"
	"database/sql/driver"
	"errors"
	"fmt"
	"strings"
	"time"
)

type Status struct {
	Applied []string `json:"applied"`
	Pending []string `json:"pending"`
}

const createHistory = `CREATE TABLE IF NOT EXISTS capillary_migrations (
 name VARCHAR(128) PRIMARY KEY, checksum CHAR(64) NOT NULL,
 dirty INTEGER NOT NULL, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`

var historyError = errors.New("cannot read migration history, check connection and permissions")

func (m Migration) checksum() string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(m.SQL)))
}

// Status only reads the catalog and ledger. An applied history must be an
// exact prefix of the local migrations, including names and checksums.
func (d *Database) Status(ctx context.Context) (Status, error) {
	exists := map[string]string{
		"sqlite":   "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='capillary_migrations'",
		"postgres": "SELECT COUNT(*) FROM pg_catalog.pg_class WHERE oid=to_regclass('capillary_migrations')",
		"mysql":    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='capillary_migrations'",
	}
	var count int
	if err := d.pool.QueryRowContext(ctx, exists[d.config.Driver]).Scan(&count); err != nil {
		return Status{}, historyError
	}
	if count == 0 {
		return d.plan(nil), nil
	}
	return d.history(ctx, d.pool)
}

func (d *Database) plan(applied []string) Status {
	status := Status{Applied: append([]string{}, applied...), Pending: []string{}}
	for _, m := range d.config.Migrations[len(applied):] {
		status.Pending = append(status.Pending, m.Name)
	}
	return status
}

func (d *Database) history(ctx context.Context, conn executor) (Status, error) {
	rows, err := conn.QueryContext(ctx, "SELECT name, checksum, dirty FROM capillary_migrations ORDER BY name")
	if err != nil {
		return Status{}, historyError
	}
	defer rows.Close()
	var applied []string
	for rows.Next() {
		var name, checksum string
		var dirty int
		if rows.Scan(&name, &checksum, &dirty) != nil {
			return Status{}, historyError
		}
		if dirty != 0 {
			return Status{}, errors.New("dirty migration, inspect capillary_migrations and repair before retrying")
		}
		n := len(applied)
		if n >= len(d.config.Migrations) || name != d.config.Migrations[n].Name || checksum != d.config.Migrations[n].checksum() {
			return Status{}, fmt.Errorf("migration history diverged at entry %d, restore the original files", n+1)
		}
		applied = append(applied, name)
	}
	if rows.Err() != nil {
		return Status{}, historyError
	}
	return d.plan(applied), nil
}

// Migrate serializes writers even across independent helper processes.
func (d *Database) Migrate(ctx context.Context) (Status, error) {
	if d.config.Driver == "mysql" {
		return d.mysqlMigrate(ctx)
	}
	// SQLite opens with _txlock=immediate. Postgres locks before reading
	// history so concurrent migrators never act on a stale plan.
	tx, err := d.pool.BeginTx(ctx, nil)
	if err != nil {
		return Status{}, errors.New("cannot start migration transaction")
	}
	defer tx.Rollback()
	if d.config.Driver == "postgres" {
		if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(1701130083, 1)"); err != nil {
			return Status{}, errors.New("cannot lock migration history")
		}
	}
	status, err := d.apply(ctx, tx)
	if err != nil {
		return Status{}, err
	}
	if tx.Commit() != nil {
		return Status{}, errors.New("migration commit failed, verify status")
	}
	return status, nil
}

func (d *Database) mysqlMigrate(ctx context.Context) (Status, error) {
	conn, err := d.pool.Conn(ctx)
	if err != nil {
		return Status{}, errors.New("cannot connect to MySQL")
	}
	defer conn.Close()
	var locked int
	if conn.QueryRowContext(ctx, "SELECT GET_LOCK('capillary_migrations', 10)").Scan(&locked) != nil || locked != 1 {
		return Status{}, errors.New("cannot lock migration history")
	}
	defer func() {
		release, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		var ok int
		if conn.QueryRowContext(release, "SELECT RELEASE_LOCK('capillary_migrations')").Scan(&ok) != nil || ok != 1 {
			// Never return a session holding a named lock to a long-lived pool.
			conn.Raw(func(any) error { return driver.ErrBadConn })
		}
	}()
	return d.apply(ctx, conn)
}

func (d *Database) apply(ctx context.Context, conn executor) (Status, error) {
	if _, err := conn.ExecContext(ctx, createHistory); err != nil {
		return Status{}, errors.New("cannot create migration history")
	}
	plan, err := d.history(ctx, conn)
	if err != nil {
		return Status{}, err
	}
	insert := "INSERT INTO capillary_migrations (name, checksum, dirty) VALUES (?, ?, 1)"
	clean := "UPDATE capillary_migrations SET dirty=0, applied_at=CURRENT_TIMESTAMP WHERE name=?"
	if d.config.Driver == "postgres" {
		insert = "INSERT INTO capillary_migrations (name, checksum, dirty) VALUES ($1, $2, 1)"
		clean = "UPDATE capillary_migrations SET dirty=0, applied_at=CURRENT_TIMESTAMP WHERE name=$1"
	}
	for _, m := range d.config.Migrations[len(plan.Applied):] {
		// MySQL can implicitly commit DDL. Persist the dirty row first so a
		// crash or partial script can never be silently replayed.
		if _, err := conn.ExecContext(ctx, insert, m.Name, m.checksum()); err != nil {
			return Status{}, errors.New("cannot record migration")
		}
		for i, statement := range strings.Split("\n"+m.SQL+"\n", "\n-- capillary:next\n") {
			if _, err := conn.ExecContext(ctx, statement); err != nil {
				return Status{}, fmt.Errorf("migration %s failed at statement %d, check db status before retrying", m.Name, i+1)
			}
		}
		result, err := conn.ExecContext(ctx, clean, m.Name)
		if err != nil {
			return Status{}, errors.New("cannot finalize migration")
		}
		if n, err := result.RowsAffected(); err != nil || n != 1 {
			return Status{}, errors.New("migration history changed unexpectedly")
		}
		plan.Applied = append(plan.Applied, m.Name)
	}
	return d.plan(plan.Applied), nil
}
