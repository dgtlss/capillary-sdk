# Trace

Trace is a read-only log viewer. Start the sample, search for `payment`, then press Enter again to visit the next match. Choose **Follow** to watch the sample generate more events. **File → Open Sample Log** resets it.

From the SDK root, run either command.

```sh
./capillary run examples/trace
./capillary run examples/trace --log "/path/to/service.log"
```

On macOS, drop one file on the window or use **File → Import Files…**. The numbers on the left are byte offsets. Click the error or warning count to jump between those rows in the current window. Scroll up to pause Follow.

The [Blood handler](src/main.blood) owns the path, the [reader](src/reader.blood) selects byte ranges, and the [renderer](web/main.js) shows one window at a time. See the [Trace guide](../../docs/trace.md) for keyboard controls, limits and the disposable-file benchmark.
