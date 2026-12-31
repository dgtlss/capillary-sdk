# Build a speech timer with Blood

Pace estimates the speaking time of a script. Paste a paragraph, choose a speed and copy the duration. A Blood package counts words and calculates time. The webview handles text entry and displays the result.

![Pace showing a 42-word speech at 120 words per minute](../../docs/images/pace.png)

## 1. Start your copy

From the SDK checkout, run the following commands.

```sh
./capillary new ../Rehearsal --template pace --id dev.example.rehearsal
./capillary inspect ../Rehearsal
./capillary dev ../Rehearsal
```

Paste `one two three four five` into the editor. At 150 words per minute the time is **0:02**. At 120 it is **0:03**. Use **Edit → Copy Duration**, Shift-Command-C on Mac or Shift-Control-C on Linux and Windows. The button and the menu use the same handler.

Choose **Edit → Clear Script…** to see the native confirmation panel. Cancel keeps the entire script. Confirming clears the editor and resets the estimate.

Pace keeps the last valid script in memory through a web reload. Closing the app or changing native code starts a new session. Keep a separate copy of original writing. The script is never saved to disk by Pace.

## 2. Trace the calculation

Open [capillary.json](capillary.json). The `packages` list includes `lib/reading`. Its [package manifest](lib/reading/package.blood) grants no host services. The [app package](src/package.blood) imports it by name. This lets you test the calculation independently or use it in another Blood project.

The [reading library](lib/reading/metrics.blood) counts each run of non-whitespace characters once. It recognizes Unicode whitespace, including non-breaking spaces. Its integer calculation rounds up to a whole second.

```blood
let seconds = (words * 60 + wpm - 1) / wpm
```

This is a speaking estimate. Punctuation and pauses do not add extra time, and languages that do not separate words with spaces need a different tokenizer.

## 3. Follow one edit through the bridge

1. [The page](web/index.html) loads the local script and stylesheet. Changing the text or speed calls `changed()` in [main.js](web/main.js).
2. After 120 ms without another edit, JavaScript calls `capillary.invoke("measure", { text, wpm })`. An edit increments a revision number so an older reply cannot overwrite a newer estimate.
3. [The Blood handler](src/main.blood) decodes a `Draft`, checks its UTF-8 byte length and allowed speed, then calls `reading.measure`. A successful edit replaces the previous draft and returns `{ words, seconds }`.
4. The page displays minutes and seconds. It leaves the input editable if validation fails. The copy button stays disabled until the estimate matches the current text.
5. The window grants `.ClipboardWrite` for copying the duration and `.Message` for native confirmation panels. The only app commands are `measure` and `draft.read`. The menu sends a `copyTime` or `clear` event to the window that owns the action.

Run `./capillary test ../Rehearsal` for the Blood tests. Run `./capillary smoke ../Rehearsal` to exercise the actual controls, menu shortcut, size limit and recovery. The smoke test uses a private clipboard.

## 4. Add a slower rehearsal speed

Try editing your copy while `dev` is running. In `web/index.html`, add this option before the 120 wpm option.

```html
<option value="90">90 wpm</option>
```

The page reloads. Choose 90 wpm. Blood still rejects the new speed because only the original three speeds are authorized. In `src/main.blood`, replace the line starting with `if draft.wpm !=` with the following.

```blood
if draft.wpm != 90 && draft.wpm != 120 && draft.wpm != 150 && draft.wpm != 180 { return capillary.invalid() }
```

The app rebuilds and restarts. Now a nine-word sentence takes six seconds at 90 wpm. To make the change repeatable, save this test as `tests/slow.js`.

```js
const input = document.querySelector("#script");
const speed = document.querySelector("#speed");
for (let i = 0; input.disabled && i < 200; i++) {
  await new Promise(resolve => setTimeout(resolve, 10));
}
input.value = "The harbour fills before the gulls begin to wake.";
speed.value = "90";
speed.dispatchEvent(new Event("change"));
const time = document.querySelector("#time");
for (let i = 0; time.textContent !== "0:06" && i < 200; i++) {
  await new Promise(resolve => setTimeout(resolve, 10));
}
if (time.textContent !== "0:06") throw new Error("Expected six seconds");
return { time: time.textContent };
```

Run the new test and package the application.

```sh
./capillary smoke ../Rehearsal --script ../Rehearsal/tests/slow.js
./capillary package ../Rehearsal
```

The release lives in `../Rehearsal/.capillary/release/`. See [Ink](../ink) for multiple windows, local storage and user-selected files.
