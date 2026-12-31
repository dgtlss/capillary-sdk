# Contour

A single-document code editor built with Capillary 1.1 and Blood 0.0.26. The renderer uses local HTML, CSS, canvas and JavaScript. No package manager, remote service or editor library is required.

![Contour displaying TypeScript and the generated terrain](../../docs/images/editor.png)

## Run on macOS

From the SDK root, with the Blood and Apple toolchains installed, run

```sh
./capillary doctor
./capillary dev examples/editor
```

Contour starts with `terrain.ts`. Blood generates a deterministic 256 × 256 elevation field and embeds all 65,536 values in an editable TypeScript module. The file contains 65,592 lines including the final blank line. Pick a point on the heightmap to jump to its sample, change the number and watch the preview update. Use the outline to return to `sampleHeight`. The preview reads integer literals and never executes the document. Changing the layout of the grid hides the preview until its shape is restored.

## Controls

| Shortcut | Action |
| --- | --- |
| ⌘O, ⌘N | Open one local file or start a blank TypeScript file |
| ⌘S | Save the opened file in place or choose a destination for the sample or a new file |
| ⇧⌘S | Save a copy through the native text dialog |
| ⌘F | Find literal text. Select text first to search for that selection. **Aa** toggles case sensitivity. |
| ⌘G, ⇧⌘G | Next or previous match. Enter and Shift-Enter also work in Find. |
| ⌘L | Enter a one-based line number and press Return |
| Esc | Close Find or Go to Line |
| ⌘B | Toggle the outline sidebar |
| Tab, Return | Insert two spaces or continue indentation |
| ⌘Z, ⇧⌘Z | Undo or redo using the native WebKit editing history |

Click a gutter number to select a line. The minimap shows a moving slice around the visible code. Click it to navigate, or hide it with the bottom-right button. Click the line and column readout to jump by number. **File → Open Sample Terrain** restores the original demo.

## File handling and limits

- The native picker sends a path to Blood through an import activation. The renderer receives an ID, basename and byte count. Blood reads regular UTF-8 files up to 16 MiB in blocks with UTF-8 boundary checks. The app accepts up to 500,000 lines and 65,536 UTF-16 units per line at open. It rejects NULs and mixed line endings and preserves uniform LF, CRLF or CR endings.
- For a file opened using ⌘O, Blood stages bounded save requests, verifies the total UTF-8 byte count and checks the original file identity, length and modification time before replacing it with `std.sys.Fs.write`. A detected conflict leaves edits in the editor. This check does not lock the file against concurrent writers.
- The SDK's Save Text panel accepts a JSON request of at most 1 MiB including escaping. This applies to copies, new files and the sample. Saving a new file does not grant a persistent path. Reopen the saved file with ⌘O to work in place. Saving a copy leaves the original document selected.
- Contour asks before discarding changes when opening another document, starting a new one or resetting the sample. **Save before closing the window or quitting.** There is no quit interception or crash recovery.
- The textarea retains the whole document for selection, editing, accessibility and undo. Only visible syntax rows and a small minimap slice are drawn. The line index is rebuilt on edits, so large files cost more memory and editing time. The line-based lexer recognizes common code tokens including Blood, TypeScript and Python. It has no parser or multiline state. Lines longer than 12,000 units render as plain text. The outline shows the first 500 recognized declarations and Find indexes the first 100,000 matches.

## Verify

Run these commands from the SDK root.

```sh
./capillary test examples/editor
./capillary smoke examples/editor --timeout 45
./capillary smoke examples/editor --minimum --timeout 45
./capillary smoke examples/editor --script examples/editor/tests/preview.js --snapshot docs/images/editor.png
```

The Blood tests exercise terrain generation, UTF-8 boundaries, rejected binary input and incomplete writes. The smoke test runs the Mac app, uses native shortcuts, tests editing and undo, saves and reopens a disposable file larger than 1 MiB, checks for external changes and verifies CRLF handling. The snapshot script captures the original sample without changing it.
