// Package data executes named statements on a reusable database/sql pool.
// Register the chosen driver (sqlite, pgx or mysql) in the importing program.
package data

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Driver     string
	Pool       Pool
	Statements map[string]Statement
	Migrations []Migration
}

type Pool struct{ MaxOpen, MaxIdle int }
type Statement struct{ Kind, SQL string }
type Migration struct{ Name, SQL string }

type Database struct {
	pool   *sql.DB
	config Config
}

// Open accepts an absolute filename for SQLite or a driver DSN for servers.
// Keep the config immutable until Close. Connections are established lazily.
func Open(config Config, source string) (*Database, error) {
	settings := config.Pool
	if settings.MaxOpen < 1 || settings.MaxOpen > 64 || settings.MaxIdle < 0 || settings.MaxIdle > settings.MaxOpen || source == "" {
		return nil, errors.New("invalid database settings")
	}
	driver := config.Driver
	switch driver {
	case "postgres":
		driver = "pgx"
	case "mysql":
	case "sqlite":
		if !filepath.IsAbs(source) {
			return nil, errors.New("expected absolute SQLite path")
		}
		path := filepath.ToSlash(source)
		if !strings.HasPrefix(path, "/") {
			path = "/" + path
		}
		file := url.URL{Scheme: "file", Path: path}
		source = file.String() + "?_pragma=busy_timeout(3000)&_pragma=foreign_keys(1)&_txlock=immediate"
	default:
		return nil, errors.New("unknown driver")
	}
	pool, err := sql.Open(driver, source)
	if err != nil {
		return nil, errors.New("cannot open database, check driver and connection settings")
	}
	pool.SetMaxOpenConns(settings.MaxOpen)
	pool.SetMaxIdleConns(settings.MaxIdle)
	pool.SetConnMaxLifetime(30 * time.Minute)
	pool.SetConnMaxIdleTime(5 * time.Minute)
	return &Database{pool, config}, nil
}

func (d *Database) Close() error       { return d.pool.Close() }
func (d *Database) Stats() sql.DBStats { return d.pool.Stats() }

type Batch struct {
	Operations []Operation `json:"operations"`
	Atomic     bool        `json:"atomic"`
}

type Operation struct {
	Name string `json:"name"`
	Args []any  `json:"args"`
}

type executor interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// Validate checks the whole batch before executing the first statement.
func (c Config) Validate(batch Batch) error {
	if len(batch.Operations) < 1 || len(batch.Operations) > 64 {
		return errors.New("expected 1 to 64 operations")
	}
	for _, op := range batch.Operations {
		stmt, ok := c.Statements[op.Name]
		if !ok || (stmt.Kind != "query" && stmt.Kind != "exec") || len(op.Args) > 128 {
			return errors.New("unknown statement or invalid argument count")
		}
		for _, arg := range op.Args {
			switch arg.(type) {
			case nil, bool, string, int, int64, float64, json.Number:
			default:
				return errors.New("expected scalar arguments")
			}
		}
	}
	return nil
}

// Run executes in order. Non-atomic operations return connections to the
// pool between calls. Atomic batches stay on a single transaction.
func (d *Database) Run(ctx context.Context, batch Batch) ([]any, error) {
	if err := d.config.Validate(batch); err != nil {
		return nil, err
	}
	var conn executor = d.pool
	var tx *sql.Tx
	if batch.Atomic {
		var err error
		tx, err = d.pool.BeginTx(ctx, nil)
		if err != nil {
			return nil, errors.New("cannot begin transaction")
		}
		defer tx.Rollback()
		conn = tx
	}
	results := make([]any, 0, len(batch.Operations))
	budget := 900 * 1024
	for i, op := range batch.Operations {
		stmt := d.config.Statements[op.Name]
		args := append([]any(nil), op.Args...)
		for j, arg := range args {
			if number, ok := arg.(json.Number); ok {
				if n, err := number.Int64(); err == nil {
					args[j] = n
				} else if f, err := number.Float64(); err == nil {
					args[j] = f
				} else {
					return nil, errors.New("invalid number")
				}
			}
		}
		failed := fmt.Errorf("database operation %d failed", i+1)
		if stmt.Kind == "exec" {
			res, err := conn.ExecContext(ctx, stmt.SQL, args...)
			if err != nil {
				return nil, failed
			}
			n, err := res.RowsAffected()
			if err != nil {
				return nil, failed
			}
			results = append(results, map[string]int64{"affected": n})
		} else {
			rows, err := conn.QueryContext(ctx, stmt.SQL, args...)
			if err != nil {
				return nil, failed
			}
			records, err := readRows(rows, &budget)
			if err != nil {
				return nil, err
			}
			results = append(results, map[string]any{"rows": records})
		}
	}
	if tx != nil && tx.Commit() != nil {
		return nil, errors.New("transaction commit failed")
	}
	return results, nil
}

func readRows(rows *sql.Rows, budget *int) ([]map[string]any, error) {
	defer rows.Close()
	invalid := errors.New("cannot decode rows")
	columns, err := rows.Columns()
	if err != nil {
		return nil, invalid
	}
	values := make([]any, len(columns))
	dest := make([]any, len(columns))
	seen := map[string]bool{}
	for i, key := range columns {
		if seen[key] {
			return nil, errors.New("use distinct column aliases")
		}
		seen[key] = true
		dest[i] = &values[i]
	}
	records := []map[string]any{}
	for rows.Next() {
		if err := rows.Scan(dest...); err != nil {
			return nil, invalid
		}
		record := map[string]any{}
		for i, key := range columns {
			v := values[i]
			switch n := v.(type) {
			case []byte:
				v = string(n)
			case int64:
				if n > 1<<53-1 || n < -(1<<53-1) {
					v = strconv.FormatInt(n, 10)
				}
			case uint64:
				if n > 1<<53-1 {
					v = strconv.FormatUint(n, 10)
				}
			}
			record[key] = v
		}
		encoded, err := json.Marshal(record)
		if err != nil {
			return nil, invalid
		}
		*budget -= len(encoded) + 1
		if len(records) >= 1000 || *budget < 0 {
			return nil, errors.New("result too large, paginate the query")
		}
		records = append(records, record)
	}
	if rows.Err() != nil {
		return nil, invalid
	}
	return records, nil
}
