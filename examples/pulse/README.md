# Pulse

Pulse is a meeting topic board. Run these commands from the SDK checkout.

```sh
./capillary run examples/pulse
./capillary smoke examples/pulse
./capillary dev examples/pulse --live
```

Edit the native topic field or choose **Draft**, enter a topic and choose **Publish**. The display window has a read grant and no commands. Both views update from the same [Blood handler](src/main.blood). [The renderer](web/main.js) uses a lazy service scope, hash navigation and one subscription per key and page.

Choose **Add vote** to increment the tally. The main window predicts the next count immediately. Blood publishes the confirmed count to both windows as a small patch, keeping the prompt unchanged. Publishing a new topic resets the tally.

In development, open the [inspector](../../docs/developer-tools.md), type in the draft field and rewind the draft. Only the unsent text participates in time travel. The [smoke script](tests/smoke.js) checks initial delivery, batched changes, two-window updates, navigation and publication. Learn more in [Shared state](../../docs/state.md).
