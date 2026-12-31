package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	"golang.org/x/oauth2"
)

// DeviceAuth creates its own request. Bind both provider calls to the overall
// deadline and reject oversized bodies before the library decodes them.
type providerTransport struct {
	ctx  context.Context
	base http.RoundTripper
}

func (t providerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	// DeviceAccessToken already supplies the shorter device-expiry deadline.
	if _, bounded := req.Context().Deadline(); !bounded {
		req = req.WithContext(t.ctx)
	}
	resp, err := t.base.RoundTrip(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	const limit = 64 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(body) > limit {
		return nil, errors.New("invalid provider reply")
	}
	resp.Body = io.NopCloser(bytes.NewReader(body))
	return resp, nil
}

func (j job) authorize(ctx context.Context, client *http.Client) (string, error) {
	provider := *client
	provider.Transport = providerTransport{ctx, client.Transport}
	ctx = context.WithValue(ctx, oauth2.HTTPClient, &provider)
	config := oauth2.Config{
		ClientID: j.ClientID, Scopes: j.Scopes,
		Endpoint: oauth2.Endpoint{
			DeviceAuthURL: j.DeviceURL, TokenURL: j.TokenURL,
			AuthStyle: oauth2.AuthStyleInParams,
		},
	}
	device, err := config.DeviceAuth(ctx)
	if err != nil || device.VerificationURI != j.VerificationURL || device.DeviceCode == "" ||
		!regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`).MatchString(device.UserCode) ||
		!device.Expiry.After(time.Now()) || device.Interval < 0 || device.Interval > 600 {
		return "", errors.New("device authorization failed or verification URL mismatch")
	}
	fmt.Fprintf(os.Stderr, "Open %s and enter %s for this request.\n", j.VerificationURL, device.UserCode)
	token, err := config.DeviceAccessToken(ctx, device)
	if err != nil || !token.Valid() || !strings.EqualFold(token.TokenType, "Bearer") ||
		!regexp.MustCompile(`^[A-Za-z0-9._~+/-]+=*$`).MatchString(token.AccessToken) {
		return "", errors.New("device authorization denied, expired or unavailable")
	}
	return token.AccessToken, nil
}
