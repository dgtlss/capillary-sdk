package data

import (
	"context"
	_ "modernc.org/sqlite"
	"path/filepath"
	"testing"
	"time"
)

func TestPool(t *testing.T) {
	cfg := Config{Driver: "sqlite", Statements: map[string]Statement{
		"create": {"exec", "CREATE TEMP TABLE sessions (id INTEGER)"},
		"insert": {"exec", "INSERT INTO sessions VALUES (?)"},
		"read":   {"query", "SELECT id FROM sessions"},
	}}
	cfg.Pool.MaxOpen, cfg.Pool.MaxIdle = 1, 1
	db, err := Open(cfg, filepath.Join(t.TempDir(), "pool.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// SQLite TEMP tables only survive on the original physical connection.
	for _, ops := range [][]Operation{
		{{Name: "create"}, {Name: "insert", Args: []any{42}}},
		{{Name: "read"}},
	} {
		if _, err := db.Run(t.Context(), Batch{Operations: ops}); err != nil {
			t.Fatal(err)
		}
	}
	if s := db.Stats(); s.Idle != 1 || s.OpenConnections != 1 || s.MaxOpenConnections != 1 {
		t.Fatal(s)
	}
	held, err := db.pool.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer held.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Millisecond)
	defer cancel()
	if _, err := db.Run(ctx, Batch{Operations: []Operation{{Name: "read"}}}); err == nil || db.Stats().WaitCount == 0 {
		t.Fatal("pool should block and respect context cancellation when full")
	}
}

func TestSimultaneousMigrations(t *testing.T) {
	cfg := Config{Driver: "sqlite", Migrations: []Migration{{"000001_setup.sql", "CREATE TABLE items (id INTEGER)"}}}
	cfg.Pool.MaxOpen, cfg.Pool.MaxIdle = 2, 1
	db, err := Open(cfg, filepath.Join(t.TempDir(), "app.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	results := make(chan error, 2)
	for range 2 {
		go func() { _, err := db.Migrate(t.Context()); results <- err }()
	}
	for range 2 {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
}
