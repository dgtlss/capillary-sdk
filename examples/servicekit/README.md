# Paper Proof

Build a local PDF proof and bundle its first-page preview with the document. This example uses only a Blood window with `.Process`, the standard process bridge, and the [ServiceKit helper](../../docs/servicekit.md).

On an Apple Silicon Mac with macOS 15+, Blood and Xcode Command Line Tools, run these commands from the SDK root.

```sh
./capillary servicekit build --app examples/servicekit
open "examples/servicekit/.capillary/servicekit/Paper Proof.app"
```

Edit the note, then choose **Save PDF and preview**. The draft switches to an image of the actual first PDF page. Each save creates three files in `~/Library/Application Support/dev.capillary.servicekit/ServiceKit/`. The ZIP contains the PDF and PNG. Existing proofs stay in the directory until you move them out.

The [policy](servicekit.json) allows only PDF creation, page rendering, ZIP creation, file reads and indexing. The [renderer](web/main.js) reads the PNG in chunks and displays it without exposing a filesystem URL. Run `python3 tests/servicekit_smoke.py` from the SDK root to exercise the flow with disposable storage.
