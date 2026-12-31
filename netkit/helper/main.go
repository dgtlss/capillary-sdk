// Command helper is a desktop process service. Its only authority is a single
// mailbox fixed when built. It neither accepts job settings nor runs netkit.
package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
)

var location string // base64-encoded local path supplied by the SDK linker
var token = regexp.MustCompile("^[a-f0-9]{32}$")

func read(root *os.Root, name string, limit int64) ([]byte, error) {
	info, err := root.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return nil, os.ErrInvalid
	}
	file, err := root.Open(name)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, limit+1))
}

func submit(root *os.Root) error {
	// Publish only a complete random token. Concurrent submissions coalesce
	// while the scheduler owns this slot, including across process restarts.
	var b [16]byte
	rand.Read(b[:])
	id := hex.EncodeToString(b[:])
	tmp := "pending-" + id
	file, err := root.OpenFile(tmp, os.O_WRONLY|os.O_EXCL|os.O_CREATE, 0600)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	_, err = file.WriteString(id)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = root.Link(tmp, "request"); errors.Is(err, os.ErrExist) {
		return nil
	}
	return err
}

func handle(root *os.Root, action string) ([]byte, error) {
	switch action {
	case "submit":
		if err := submit(root); err != nil {
			return nil, err
		}
	case "status":
	default:
		return nil, os.ErrInvalid
	}
	pending, err := read(root, "request", 32)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err == nil && !token.Match(pending) {
		return nil, os.ErrInvalid
	}
	reply, err := read(root, "reply", 128<<10)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	var status struct{ ID string }
	if err == nil {
		if json.Unmarshal(reply, &status) != nil || !token.MatchString(status.ID) {
			return nil, os.ErrInvalid
		}
		if pending == nil || status.ID == string(pending) {
			return reply, nil
		}
	}
	if pending != nil {
		return json.Marshal(map[string]string{"id": string(pending), "state": "waiting"})
	}
	return []byte(`{"state":"idle"}`), nil
}

func main() {
	data, err := io.ReadAll(io.LimitReader(os.Stdin, 65))
	var action string
	path, decodeErr := base64.StdEncoding.DecodeString(location)
	if len(os.Args) != 1 || decodeErr != nil || !filepath.IsAbs(string(path)) || err != nil ||
		len(data) > 64 || json.Unmarshal(data, &action) != nil {
		os.Exit(1)
	}
	root, err := os.OpenRoot(string(path))
	if err != nil {
		os.Exit(1)
	}
	defer root.Close()
	reply, err := handle(root, action)
	if err != nil {
		os.Exit(1)
	}
	if _, err = os.Stdout.Write(reply); err != nil {
		os.Exit(1)
	}
}
