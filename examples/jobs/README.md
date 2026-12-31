# Bulletin

Refresh a station report through a [persistent queue](../../docs/jobs.md). The fixture serves one plain-text route on IPv4 loopback. The app can submit or check a refresh while an external scheduler handles the transfer.

From the SDK root, start the fixture in one terminal.

```sh
python3 examples/jobs/fixture.py
```

On macOS, use another terminal to build a local copy and start the scheduler.

```sh
queue="$(mktemp -d)"
./capillary network jobs helper bulletin examples/jobs --directory "$queue" --allow-loopback --app
open examples/jobs/.capillary/jobs/Bulletin.app
./capillary network jobs run examples/jobs --directory "$queue" --allow-loopback --desktop bulletin --wait 180
```

On Windows, use a developer PowerShell with the native prerequisites. Use a private folder under the current user profile.

```powershell
$queue = (New-Item -ItemType Directory -Path "$env:LOCALAPPDATA\BulletinDemoQueue").FullName
.\capillary.cmd network jobs helper bulletin examples/jobs --directory "$queue" --allow-loopback --app
Start-Process ".\examples\jobs\.capillary\jobs\Bulletin\Bulletin.exe"
.\capillary.cmd network jobs run examples/jobs --directory "$queue" --allow-loopback --desktop bulletin --wait 180
```

Choose **Refresh**. Close and reopen the built app to check the last result. The scheduler exits after three minutes or 16 attempts. Run the same scheduler command again to handle new requests. The local helper embeds the queue path. Rebuild it when changing that path. Stop the fixture with Ctrl+C and remove the disposable queue when finished.

For a terminal-only run on macOS or Linux, keep the fixture running and use the following commands from the SDK root.

```sh
queue="$(mktemp -d)"
./capillary network jobs enqueue bulletin examples/jobs --directory "$queue" --allow-loopback --runs 2 --interval 2
./capillary network jobs run examples/jobs --directory "$queue" --allow-loopback --limit 2 --wait 10
./capillary network jobs list examples/jobs --directory "$queue"
```

Use `./capillary network jobs result ID examples/jobs --directory "$queue"` with the returned ID to read the last complete bulletin.
