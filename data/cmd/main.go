// capillary-db is built with exactly one driver and trusted project metadata.
package main

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/user"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/dgtlss/capillary-sdk/data"
)

//go:embed project.json
var project []byte

type settings struct {
	data.Config
	AppID string
}

func (s settings) directory() (string, error) {
	base := os.Getenv("CAPILLARY_DATABASE_DIR")
	if base == "" {
		root, err := os.UserConfigDir()
		if err != nil && runtime.GOOS == "darwin" {
			// The macOS process service intentionally supplies only PATH.
			account, lookupErr := user.Current()
			if lookupErr == nil {
				root = filepath.Join(account.HomeDir, "Library", "Application Support")
			}
		}
		base = filepath.Join(root, "Capillary", s.AppID, "database")
	}
	if !filepath.IsAbs(base) {
		return "", errors.New("expected an absolute database directory")
	}
	return base, nil
}

func (s settings) source(action string) (string, error) {
	if s.Driver != "sqlite" {
		if dsn := os.Getenv("CAPILLARY_DATABASE_DSN"); dsn != "" {
			return dsn, nil
		}
	}
	base, err := s.directory()
	if err != nil {
		return "", err
	}
	if s.Driver == "sqlite" {
		if action != "status" && os.MkdirAll(base, 0700) != nil {
			return "", errors.New("cannot create SQLite directory")
		}
		return filepath.Join(base, "app.sqlite"), nil
	}
	path := filepath.Join(base, s.Driver+".dsn")
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 16384 || (runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0) {
		return "", errors.New("set CAPILLARY_DATABASE_DSN or provision a private " + s.Driver + ".dsn file")
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return "", errors.New("cannot read connection settings")
	}
	return strings.TrimSpace(string(content)), nil
}

func request(in io.Reader) (data.Batch, error) {
	const limit = 1 << 20
	input, err := io.ReadAll(io.LimitReader(in, limit+1))
	var batch data.Batch
	decoder := json.NewDecoder(bytes.NewReader(input))
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err != nil || len(input) > limit || decoder.Decode(&batch) != nil || decoder.Decode(new(any)) != io.EOF {
		return batch, errors.New("expected a JSON batch up to 1 MiB")
	}
	return batch, nil
}

func execute() (any, error) {
	var s settings
	if json.Unmarshal(project, &s) != nil || s.AppID == "" {
		return nil, errors.New("build the project with capillary db build")
	}
	action, timeout := "app", 4*time.Second
	// Only trusted CLI callers can supply argv. Process.run always passes
	// exactly one JSON value on stdin and cannot set a command-line action.
	if len(os.Args) > 1 {
		action, timeout = os.Args[1], 120*time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	var batch data.Batch
	if action == "app" || action == "run" {
		var err error
		batch, err = request(os.Stdin)
		if err != nil {
			return nil, err
		}
		if err = s.Validate(batch); err != nil {
			return nil, err
		}
	}
	source, err := s.source(action)
	if err != nil {
		return nil, err
	}
	if action == "status" && s.Driver == "sqlite" {
		if _, err := os.Stat(source); os.IsNotExist(err) {
			status := data.Status{Applied: []string{}, Pending: []string{}}
			for _, migration := range s.Migrations {
				status.Pending = append(status.Pending, migration.Name)
			}
			return status, nil
		}
	}
	db, err := data.Open(s.Config, source)
	if err != nil {
		return nil, err
	}
	defer db.Close()
	switch action {
	case "status":
		return db.Status(ctx)
	case "migrate":
		return db.Migrate(ctx)
	case "app", "run":
		if s.Driver == "sqlite" && action == "app" {
			status, err := db.Status(ctx)
			if err != nil {
				return nil, err
			}
			if len(status.Pending) > 0 {
				if _, err = db.Migrate(ctx); err != nil {
					return nil, err
				}
			}
		}
		results, err := db.Run(ctx, batch)
		if err != nil {
			return nil, err
		}
		return map[string]any{"results": results}, nil
	default:
		return nil, errors.New("unknown command")
	}
}

func main() {
	value, err := execute()
	if err != nil {
		value = map[string]string{"error": err.Error()}
	}
	json.NewEncoder(os.Stdout).Encode(value)
}
