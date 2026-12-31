# Ink

<img src="artifacts/app-icon/v1/Ink.png" width="96" alt="Ink’s enamel swatch fan icon">

Ink is a two-window colour tool. Its Blood model combines five editable sRGB colours into a palette. The main window can edit, save and export palettes. The inspector can read a pair of colours and change the comparison. It has no storage, clipboard or file grants.

## Follow a command

1. [Window declarations](src/main.blood) expose `palette.edit` only to the main page. The request contains a zero-based index and a six-digit hexadecimal colour with a leading #.
2. The Blood handler validates the input, normalizes the colour and saves the previous palette. A new edit clears redo history. Up to 50 states can be undone.
3. A successful reply carries the new snapshot. The handler also emits `contrast.changed` to the inspector and updates the main window title.
4. [Colour functions](src/colour.blood) use the WCAG 2.2 relative luminance calculation. Normal text requires a contrast ratio of 4.5, large text requires 3 and enhanced normal text requires 7. Decisions use the full ratio before display rounding.

From the SDK root run `./capillary test examples/ink`. The Blood tests cover hex validation, contrast boundaries, branching history, library validation and 256 CSS round trips. The shuffle handler uses `std.sys.Clock` to vary its seed. Tests replace the clock with a fixed provider.

## Run Ink

```sh
./capillary run examples/ink
```

![Ink showing a coastline painted with the current five colours](../../docs/images/ink.png)

- Open the palette name to choose a collection or saved palette. **Shuffle** generates a new palette. The two arrows perform undo and redo.
- Select a swatch to open the system colour picker, or edit the six hex digits below it. Each copy button writes that colour to the clipboard.
- **Save** names the current palette and stores it in the application’s local library. Select the filled heart to remove a saved entry. The editor keeps the colours.
- **Contrast** opens a second native window. Choose different text and background colours or swap them. Keep it open while you change the palette. The inspector receives a fresh result from Blood.
- **Export CSS** writes five custom properties, `--ink-1` through `--ink-5`, to a location you choose. **File → Import CSS** reads Ink’s format with one declaration per line. Only hexadecimal colours are accepted. Arbitrary CSS is never evaluated.

Use Command on macOS and Control on Linux and Windows. The shortcuts are S to save a palette, O to import, E to export, R to shuffle and I to open the inspector. A named palette survives an app restart. Transient edits and undo history are session-local.

<img alt="Contrast inspector showing an 11.61 to 1 contrast ratio" width="350" src="../../docs/images/contrast.png">

## Test the webviews

```sh
./capillary smoke examples/ink --appearance light --snapshot build/ink.png
./capillary smoke examples/ink --window contrast --script examples/ink/tests/contrast.js \
  --minimum --appearance dark --snapshot build/contrast.png
```

The [main smoke test](tests/smoke.js) edits a colour, undoes and redoes the edit, persists and deletes a palette, checks Unicode storage, exports and re-imports CSS in memory and opens a second window. The [inspector test](tests/contrast.js) swaps foreground and background, verifies pass and fail cases and attempts unauthorized commands. The tests use disposable storage and a separate clipboard.

### File dialogs

```sh
./capillary smoke examples/ink --script examples/ink/tests/dialogs.js
```

The [dialog test](tests/dialogs.js) uses a temporary file to exercise a missing-file error and a Unicode CSS save, reopen and import. It then displays and cancels the native open and save panels automatically. A concurrent panel request must return `busy`. No manual file selection is needed.

## Handling storage failures

The [library helper](web/library.js) waits for a successful read and validates the saved collection in Blood before allowing changes. If loading fails, choose **Retry**. The rest of the editor and CSS export still work. A save or deletion first requests a proposed collection from Blood. Only a successful native write is followed by `library.commit`. This keeps the working palette, its name and the previous collection intact on write failure.

```sh
./capillary smoke examples/ink --script examples/ink/tests/storage.js
```

This test uses a real webview and Blood handlers with a deliberately failing storage adapter. It verifies that a failed read prevents writes and that simulated disk errors during save or delete do not alter the model.
