# Network clients

Use `capillary network` in a trusted terminal, build job or supervised background process on macOS, Windows or Linux. Each operation selects one reviewed URL by name. Nothing connects on app startup or during project inspection. These CLI clients are independent of the [macOS](services-mac.md) and [Windows](services-windows.md) HTTP service and give windows no new permissions.

The [CLI](../tools/network.py) validates the project and builds a temporary [Go worker](../netkit/main.go) from the SDK. Install Go 1.26 or newer for live commands. The first build may download modules pinned by [go.sum](../netkit/go.sum). The worker trusts the job file written by the CLI. **Never bundle it as a process service or accept a job file from a renderer.** The desktop bridge requires a single reply within five seconds. Streaming, authorization and scheduled work run outside that bridge.

For work that must survive a restart, use [persistent network jobs](jobs.md). The queue supports conditional snapshots, streamed downloads and receive-only WebSockets. It also offers a separate, restricted [desktop helper](../examples/jobs/README.md) for submitting and checking one named endpoint.

## Declare trusted endpoints

Run `capillary network init` in a Capillary project. This creates an empty `network.json` beside `capillary.json`. Edit it to list only endpoints you control or trust. The following names and domains are illustrative. Replace them with the provider's exact URLs and a public client ID before connecting.

```json
{
  "endpoints": {
    "feed": {
      "kind": "stream",
      "url": "https://api.example.com/events",
      "maxBytes": 4194304,
      "timeoutSeconds": 30
    },
    "updates": {
      "kind": "socket",
      "url": "wss://api.example.com/updates"
    },
    "profile": {
      "kind": "oauth",
      "url": "https://api.example.com/me",
      "clientID": "public-desktop-client",
      "deviceURL": "https://login.example.com/device/code",
      "tokenURL": "https://login.example.com/oauth/token",
      "verificationURL": "https://login.example.com/activate",
      "scopes": ["profile:read"]
    },
    "catalog": {
      "kind": "sync",
      "url": "https://api.example.com/catalog"
    }
  }
}
```

Run `capillary network inspect --json` to check names, kinds, limits and plain HTTP fixture flags offline. Both `init` and `inspect` work without Go. The Python function `network.report(project)` returns the same summary without URLs or OAuth settings. All subcommands take an optional project directory after the required positional arguments, e.g. `capillary network stream feed ./Notes`.

- Review the file itself before running a live command, especially the recipient of OAuth tokens. Project authors select the destinations. There is no DNS or private-address filter. The CLI does not accept arbitrary resource URLs, headers or credentials as command arguments.
- The file accepts up to 64 KiB of UTF-8 JSON and 64 entries. Names start with a lowercase ASCII letter, followed by at most 47 lowercase letters, digits, underscores or hyphens. Unknown fields and duplicate keys are rejected.
- Use HTTPS for GET and provider URLs, WSS for sockets. Use lowercase ASCII hostnames or IPv4, an optional port and a path made of ASCII letters, digits, slash, dot, underscore, hyphen and tilde. Credentials, queries, fragments, percent escapes and dot segments are rejected. The worker verifies certificates, ignores environment proxies, has no cookie jar and never follows redirects. It does not request automatic compression.
- For disposable local tests only, declare an exact `http://127.0.0.1:PORT/path` or `ws://127.0.0.1:PORT/path` and also pass `--allow-loopback` on each invocation. All URLs in one OAuth fixture must use this form. Use dummy data and codes only.
- `maxBytes` accepts 1 through 16,777,216 bytes and defaults to 1,048,576. `timeoutSeconds` accepts 1 through 120 seconds and defaults to 15. OAuth accepts up to 600 seconds and defaults to 120. Both limits are integers. The network deadline includes connection setup. A separate CLI watchdog allows two seconds of cleanup beyond the full operation budget. Go build time is separate.

## Stream a response

```sh
capillary network stream feed > feed.bin
```

The command writes the HTTP 200 body incrementally as raw bytes to stdout. The limit applies to the body after HTTP transfer framing. An excessive known length fails before output. A chunked response, timeout or interrupted transfer can leave partial output. Check the exit code before publishing or consuming saved files. Treat stdout as untrusted data and protect files and logs that contain private responses.

## Exchange WebSocket messages

```sh
printf '%s' '{"subscribe":"notes"}' | capillary network socket updates --send --messages 3
```

With `--send`, the worker reads stdin through EOF and sends one UTF-8 text message, including any trailing newline. Omit the flag to listen only. The worker receives exactly `--messages` messages (default 1, range 1–256) and writes one JSON object per line. Text arrives as `{"text":"ready"}`, binary as base64 in `{"binary":"AQI="}`. The byte limit applies separately to the outbound message and the combined inbound payloads before JSON encoding. The deadline covers the exchange. Early close or invalid text fails the operation. The connection ends after the requested count. There is no automatic reconnect or interactive duplex shell.

## OAuth device authorization

```sh
capillary network oauth profile > profile.json
```

Use a provider supporting [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628) for a public client with no secret. The worker uses [Go OAuth2](https://pkg.go.dev/golang.org/x/oauth2) to request a device code and poll the token endpoint, including pending and slow-down handling. Configure the provider's fixed verification URL exactly. The returned URL must match before the CLI prints it and the short user code on stderr. Open that page yourself, check the provider, client and requested scopes, then approve only your own request. Keep stderr private and avoid recording the code.

Provider replies are limited to 64 KiB each. The device response must supply an expiry and a 1–64 character user code containing only ASCII letters, digits, underscore or hyphen. The code polling interval may be up to 600 seconds. The provider must return a valid Bearer token. The CLI uses it for **one GET to the configured resource** and streams the result as above. The timeout covers the entire flow. There is no local callback server, credential store, refresh, token export or reuse by other commands. Device and access tokens stay in worker memory. The provider and resource are trusted to handle credentials and response data appropriately.

## Background snapshot sync

```sh
cache="$(mktemp -d)"
capillary network sync catalog --directory "$cache" --interval 60 --runs 12 > "$cache/status.jsonl" &
worker=$!
wait "$worker"
```

This POSIX shell example runs a bounded one-way download in the background. The CLI stays attached to this schedule. Use [network jobs](jobs.md) to persist the schedule and ETag across restarts. Run it directly for a single refresh, or use your platform's process supervisor or task scheduler. No daemon, login item or OS schedule is installed. Use Ctrl+C to stop foreground work. The job cannot run while the machine is asleep.

- Supply a dedicated existing absolute directory outside the project. On Unix it must be owned by you with no group or other access. On Windows provision a current-user ACL yourself. Use a separate directory per project and a single writer per endpoint. The worker replaces `capillary-catalog.snapshot` for the example above. These are plaintext files. Clean up snapshots and any interrupted `.partial-*` files when no longer needed.
- The first GET is immediate. `--runs` defaults to 1 and accepts 1–1440 attempts. `--interval` defaults to 60 and accepts 1–3600 seconds between completed attempts. The timeout and byte limit apply per attempt. The sum of all timeouts and waits cannot exceed 24 hours.
- A complete HTTP 200 body is staged privately in the same directory and renamed into place. File replacement semantics follow the OS. Windows can reject replacement of an open file. A failed transfer leaves the previous snapshot in place. An ETag from a successful response is reused within that worker for conditional requests. HTTP 304 retains the existing file. No uploads, conflict merging or OAuth credentials are involved.
- Each attempt writes a status line such as `{"attempt":1,"ok":true,"updated":true}`. Failures do not cancel later scheduled attempts. The final attempt determines the exit status. Use the status lines to detect earlier failures.

## Verification

```sh
(cd netkit && go test ./... && go vet ./...)
python3 tests/network_test.py
```

The tests use disposable loopback fixtures, generated test certificates and dummy OAuth responses. The CLI integration checks skip live operations when Go is unavailable.
