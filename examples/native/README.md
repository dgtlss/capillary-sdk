# Takebook

Review six sample field recordings in a Blood-only desktop app. The names and notes are fixtures. No audio files, web assets or frontend tools are needed. Edits last for one session.

From the SDK root, run

```sh
./capillary test examples/native
./capillary smoke examples/native
./capillary dev examples/native
```

Select a take and edit its notes. Choose **Keep** or **Cut** to add it to the edit list. **Pending** removes the decision. The cleanup flag stays with the take and appears in the edit list for kept takes. Switch takes and come back to check your changes.

Type `ferry` and press Return repeatedly to cycle through matching names and notes. Return or double-click on a list item runs **Keep Take**. **Next Pending** wraps through the remaining undecided recordings. The File menu exposes the same three commands.

[The Blood implementation](src/main.blood) pairs the list and editor in one row. Selection updates the detail fields silently. [The smoke script](tests/smoke.json) checks decisions, search misses, Unicode edits, and restoration of per-take notes and flags. See the [native renderer guide](../../docs/plain.md) for widget contracts and platform requirements.
