package main

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestTLSAndRedirects(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/redirect":
			http.Redirect(w, r, "/forbidden", http.StatusTemporaryRedirect)
		case "/forbidden":
			t.Error("followed redirect")
		default:
			w.Write([]byte("verified"))
		}
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	j := job{URL: server.URL, MaxBytes: 8}
	if _, err := j.get(ctx, newClient(), "", ""); err == nil {
		t.Fatal("accepted untrusted certificate")
	}
	client := newClient()
	client.Transport.(*http.Transport).TLSClientConfig = server.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	resp, err := j.get(ctx, client, "", "")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var output bytes.Buffer
	if err := copyBody(&output, resp.Body, j.MaxBytes); err != nil || output.String() != "verified" {
		t.Fatalf("unexpected GET: %q, %v", output.Bytes(), err)
	}
	j.URL += "/redirect"
	if _, err := j.get(ctx, client, "sensitive", ""); err == nil {
		t.Fatal("expected redirect failure")
	}
}

func TestProviderLimits(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, strings.Repeat("x", 65537))
	}))
	defer server.Close()
	ctx, cancel := context.WithCancel(t.Context())
	client := newClient()
	client.Transport = providerTransport{ctx, client.Transport}
	if _, err := client.Get(server.URL); err == nil {
		t.Error("accepted oversized provider response")
	}
	cancel()
	if _, err := client.Get(server.URL); err == nil || !strings.Contains(err.Error(), "canceled") {
		t.Fatal("ignored canceled provider context")
	}
}
