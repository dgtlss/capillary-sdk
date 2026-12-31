// Command netkit is an internal CLI worker. tools/network.py validates a
// trusted project and writes a private file containing one selected job.
// Never expose this executable as a renderer process service.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"
)

type job struct {
	Kind, URL                                      string
	MaxBytes                                       int64
	TimeoutSeconds                                 int
	ClientID, DeviceURL, TokenURL, VerificationURL string
	Scopes                                         []string
	Send                                           bool
	Messages                                       int
	Target                                         string
	Interval, Runs                                 int
	Scheduled                                      bool
	ETag                                           string
}

func newClient() *http.Client {
	return &http.Client{
		Transport: &http.Transport{
			MaxResponseHeaderBytes: 64 << 10,
			DisableCompression:     true,
			// No environment proxy, persistent connections or HTTP/2 origin reuse.
			DisableKeepAlives: true,
		},
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func (j job) get(ctx context.Context, client *http.Client, token, etag string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, j.URL, nil)
	if err != nil {
		return nil, errors.New("invalid request")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.New("GET failed")
	}
	if resp.StatusCode == http.StatusNotModified && etag != "" {
		return resp, nil
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("expected HTTP 200, received %d", resp.StatusCode)
	}
	if resp.ContentLength > j.MaxBytes {
		resp.Body.Close()
		return nil, errors.New("response exceeds maxBytes")
	}
	return resp, nil
}

// Never write the extra byte used to detect overflow on chunked bodies.
func copyBody(dst io.Writer, src io.Reader, limit int64) error {
	n, err := io.Copy(dst, io.LimitReader(src, limit))
	if err != nil {
		return errors.New("incomplete transfer")
	}
	if n == limit {
		var probe [1]byte
		if n, err := io.ReadFull(src, probe[:]); n != 0 || err != io.EOF {
			return errors.New("response exceeds maxBytes or is incomplete")
		}
	}
	return nil
}

func (j job) socket(ctx context.Context, client *http.Client) error {
	var message []byte
	if j.Send {
		var err error
		message, err = io.ReadAll(io.LimitReader(os.Stdin, j.MaxBytes+1))
		if err != nil || int64(len(message)) > j.MaxBytes || !utf8.Valid(message) {
			return errors.New("expected UTF-8 stdin within maxBytes")
		}
	}
	conn, _, err := websocket.Dial(ctx, j.URL, &websocket.DialOptions{HTTPClient: client})
	if err != nil {
		return errors.New("WebSocket handshake failed")
	}
	defer conn.CloseNow()
	if j.Send && conn.Write(ctx, websocket.MessageText, message) != nil {
		return errors.New("WebSocket write failed")
	}
	out := json.NewEncoder(os.Stdout)
	remaining := j.MaxBytes
	for range j.Messages {
		conn.SetReadLimit(remaining)
		kind, data, err := conn.Read(ctx)
		if err != nil {
			return errors.New("WebSocket closed early, exceeded maxBytes or failed")
		}
		remaining -= int64(len(data))
		var event any = map[string][]byte{"binary": data}
		if kind == websocket.MessageText {
			if !utf8.Valid(data) {
				return errors.New("invalid WebSocket text")
			}
			event = map[string]string{"text": string(data)}
		}
		if out.Encode(event) != nil {
			return errors.New("cannot write message")
		}
	}
	return nil
}

func (j job) run() error {
	client := newClient()
	timeout := time.Duration(j.TimeoutSeconds) * time.Second
	if j.Kind == "sync" && !j.Scheduled {
		return j.sync(client, timeout)
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	var token string
	switch j.Kind {
	case "socket":
		return j.socket(ctx, client)
	case "oauth":
		var err error
		token, err = j.authorize(ctx, client)
		if err != nil {
			return err
		}
	case "stream", "sync":
	default:
		return errors.New("unknown operation")
	}
	resp, err := j.get(ctx, client, token, j.ETag)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if err := copyBody(os.Stdout, resp.Body, j.MaxBytes); err != nil {
		return err
	}
	if j.Kind == "sync" {
		// The supervisor commits this validator and the staged body together.
		return json.NewEncoder(os.Stderr).Encode(map[string]any{
			"updated": resp.StatusCode == http.StatusOK, "etag": resp.Header.Get("ETag"),
		})
	}
	return nil
}

func main() {
	// Transport diagnostics and provider errors may include untrusted private data.
	log.SetOutput(io.Discard)
	if len(os.Args) != 2 {
		os.Exit(1)
	}
	config, err := os.ReadFile(os.Args[1])
	var j job
	if err != nil || json.Unmarshal(config, &j) != nil {
		fmt.Fprintln(os.Stderr, "Invalid network job.")
		os.Exit(1)
	}
	if j.Scheduled {
		// The supervisor holds the write end open only while it owns the job.
		go func() {
			var b [1]byte
			os.Stdin.Read(b[:])
			os.Exit(1)
		}()
	}
	if err = j.run(); err != nil {
		fmt.Fprintln(os.Stderr, "Network:", err)
		os.Exit(1)
	}
}
