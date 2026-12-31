# WebSocket jobs

Request one incoming message from a reviewed WSS endpoint through Capillary's desktop jobs helper. A separate scheduler connects, receives one message and disconnects. This integration runs locally with the web renderer on macOS or Windows. It provides no live socket, outbound messages, subscriptions, custom headers or automatic reconnect.

## Settings and permissions

Review the plugin, then run `./capillary add @capillary/websockets --trust` from the app directory with your SDK launcher. Add `capillary-jobs` to `services.process` in `capillary.json` using `./capillary add process --executable capillary-jobs`. Grant `.Process` only to trusted windows in `src/main.blood`. Every script in those windows can call every declared helper. The plugin adds no grants and requires no HTTP or filesystem permission.

Add a reviewed endpoint to `network.json` beside `capillary.json`. Replace the example URL with a service that sends a message without waiting for a subscription.

```json
{
  "endpoints": {
    "updates": {
      "kind": "socket",
      "url": "wss://events.example.com/updates",
      "maxBytes": 8192,
      "timeoutSeconds": 15
    }
  }
}
```

Install Go 1.26+ and the SDK's desktop build prerequisites. Use a private, dedicated queue directory outside your project and renderer-accessible storage. This macOS example builds a local app, then runs the scheduler for up to 300 seconds of waiting or 16 attempts. Launch the app from `.capillary/jobs` while the scheduler runs.

```sh
queue="$HOME/.my-app-updates"
mkdir -m 700 "$queue"
./capillary network jobs helper updates --directory "$queue" --app
./capillary network jobs run --directory "$queue" --desktop updates --wait 300
```

On Windows, use a directory with a current-user ACL, set `$queue` to its absolute path in PowerShell and use `.\capillary.cmd` for both commands. Use local storage with hard-link support. The queue and replies are plaintext. The helper embeds a local mailbox path. Rebuild after changing the path or endpoint. Ordinary app builds omit the helper. Never bundle the internal network worker. See the [jobs guide](https://github.com/dgtlss/capillary-sdk/blob/v1.2.0/docs/jobs.md) for scheduling and cleanup.

## Usage

From a module at the web root, request a message and check the latest reply. Reuse the returned ID to detect another submission replacing your result.

```js
import { submit, status } from "./capillary-plugins/@capillary/websockets/index.js";

export async function receive() {
  let job = await submit();
  if (job.state === "idle") throw new Error("No job submitted");
  const id = job.id;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (job.state === "idle" || job.id !== id) throw new Error("Job no longer current");
    if (job.state === "failed") throw new Error(job.error);
    if (job.state === "cancelled") throw new Error("Job cancelled");
    if (job.state === "succeeded") return job.message;
    await new Promise(resolve => setTimeout(resolve, 500));
    job = await status();
  }
  throw new Error("Still pending. Check status again later.");
}
```

A message contains either `text` (string) or `binary` (Uint8Array). Treat both as untrusted data. Results over 65,536 bytes after JSON framing and base64 encoding of binary messages return `message: null`. Read those with `./capillary network jobs result ID --directory "$queue"`. Bridge errors and invalid replies reject the promise.

Submissions coalesce while a request is pending. Only the latest desktop reply is available. A stopped scheduler or full queue can leave a request waiting. Restart the scheduler with the same directory and use the CLI to forget old terminal jobs before reaching 128 entries. Stopping polling does not cancel work.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` with Node 22 in this directory or `node tests/test.mjs` on newer Node versions that removed the flag. Tests use offline desktop replies.
