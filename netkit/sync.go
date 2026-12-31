package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

func (j job) refresh(ctx context.Context, client *http.Client, etag string) (string, bool, error) {
	resp, err := j.get(ctx, client, "", etag)
	if err != nil {
		return etag, false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified {
		return etag, false, nil
	}
	file, err := os.CreateTemp(filepath.Dir(j.Target), ".partial-*")
	if err != nil {
		return etag, false, errors.New("cannot create snapshot")
	}
	defer os.Remove(file.Name())
	err = copyBody(file, resp.Body, j.MaxBytes)
	if file.Close() != nil || err != nil || ctx.Err() != nil || os.Rename(file.Name(), j.Target) != nil {
		return etag, false, errors.New("incomplete snapshot or replacement failed")
	}
	return resp.Header.Get("ETag"), true, nil
}

func (j job) sync(client *http.Client, timeout time.Duration) error {
	out := json.NewEncoder(os.Stdout)
	var etag string
	var err error
	for i := 1; i <= j.Runs; i++ {
		if i > 1 {
			time.Sleep(time.Duration(j.Interval) * time.Second)
		}
		if _, statErr := os.Stat(j.Target); statErr != nil {
			etag = ""
		}
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		var updated bool
		etag, updated, err = j.refresh(ctx, client, etag)
		cancel()
		if out.Encode(map[string]any{"attempt": i, "ok": err == nil, "updated": updated}) != nil {
			return errors.New("cannot write sync status")
		}
	}
	return err
}
