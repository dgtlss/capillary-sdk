# Shared state and command batches

Run `capillary new Pulse --template pulse` and `capillary dev Pulse --live` to try the [two-window example](../examples/pulse/README.md). The main window and read-only display share a topic. A native text field is bound to the same value.

## Publish from Blood

Declare the keys each renderer can read. Only grant write commands to windows that need them.

```blood
capillary.Window {
    title: "Ledger", states: ["transactions", "filter"]
    commands: ["clear", "count", "balance"]
    toolbar: [capillary.Control {
        id: "query", kind: "search", label: "Search", state: "filter"
    }]
}
```

Call `ui.publish("transactions", state.rows)` in the handler on `.Started` and again after each successful change. Any JSON-encodable value works. Publishing a key with no readers or bound controls returns `bad_state`. A control binding accepts a string in the control's normal format, including `"true"` or `"false"` for toggles. The renderer needs its own read grant even if a control in that window displays the value. Native edits arrive as `.Control` requests. Validate the edit and publish it to reflect it elsewhere. Programmatic control changes are silent.

```js
const transactions = capillary.state("transactions");
const stop = transactions.subscribe(rows => renderTable(rows), console.error);
// One independent read, for example when exporting the current table.
const rows = await transactions.get();
// Call when the view unmounts.
stop();
```

Subscription starts listening before reading the current value. Each publication has a version so a late read cannot replace a newer value. Unpublished keys return `undefined` and listeners wait. A published JSON null delivers `null`. Denied reads reject with `forbidden`. The optional error callback receives initial read failures and exceptions raised by synchronous listeners. In TypeScript, run `capillary types --window main` to generate `CapillaryStates` from declarations and simple publications. Annotate ambiguous cases with a Blood comment such as `// @state transactions Vec<Row>`.

The session keeps the latest value of each key until exit. Reopened controls get their current values on Ready. Subscriptions belong to the page, so register them again after a reload. Use [settings](renderer.md#versioned-settings) for persistence. Never publish credentials. Each granted page can inspect all values it receives.

Keys follow the command naming rules with a 54-character limit. Reserve `cap.state.*` event names for framework delivery. The store holds up to 128 keys, 512 KiB per encoded value and 4 MiB of values overall. Every recipient and bound control counts toward the per-reply limits of 128 actions and 4 MiB after encoding. A failed reply or invalid effect discards the proposed publications. Validate mutations to your own `app.State` before committing them.

## Read a signal

```js
const topic = capillary.signal("topic");
const stop = topic.subscribe(text => { output.textContent = text; }, showError);
await topic.ready;
console.log(topic.value); // Synchronous, no request.

// When this view unmounts
stop();
topic.dispose();
```

Each document shares one subscription, one initial read and one deeply frozen snapshot per key across signals, live handles and callback subscriptions. Each window needs its own grant. Blood sends the same confirmed changes to all granted windows. Independent calls to `state(key).get()` still read the store directly.

A signal starts listening immediately. `ready` resolves after the initial read, including when the key has never been published. Until a publication arrives, `value` is `undefined` and `version` is zero. A subscriber immediately receives the current value if available, including JSON null. Reading `value` does no serialization or bridge work.

Use the function returned by `subscribe` to remove one listener. Disposing a handle removes all of its listeners. Other handles stay active until they too are disposed or the page exits. A failed initial read rejects `ready` and closes the affected handles.

### Bind a command

The second argument names app commands. Bind only commands the window may invoke. Blood checks the actual grant on every call. A read grant alone never authorizes writing.

```js
// The window declares states: ["counter"] and commands: ["increment"].
// Blood publishes the initial number and publishes again on success.
const counter = capillary.signal("counter", {
  increment: value => value + 1,
});
counter.subscribe(value => { display.textContent = value; });
await counter.ready;
try {
  await counter.increment();
} catch (error) {
  showError(error); // Any rejected prediction has already been rolled back.
}
```

A function predicts the next value from the current snapshot and optional command payload. Use a synchronous, pure function that returns a JSON value. The command returns the usual `invoke` promise result. Binding a name to `null` invokes it without a prediction. Dotted names work with brackets, as in [Pulse](../examples/pulse/web/main.js).

Predictions appear immediately on signals for the same key in this page. Other windows, `state().live()` and legacy callback subscriptions see only published data. Predictions do not advance `version`. A command called before startup waits for the read. An unpublished key skips prediction until its first value arrives.

On rejection, the signal removes that edit and replays later edits over the remaining value. An echo of an earlier edit keeps later predictions visible. A conflicting publication replaces speculative values, so delayed failures cannot restore stale data. Always publish the true value in a successful handler, even when correcting or clamping the prediction. A successful reply by itself leaves the predicted value visible locally until Blood publishes.

### How updates travel

`ui.publish` always stages a complete JSON value. When two successive objects have the same fields in the same order, Blood compares their top-level fields. If the difference is small enough to save space, it sends a patch containing just the changed fields and the previous and next versions. A changed array or nested object replaces that whole field. An unchanged nested object retains its identity in the renderer. Changes of shape, small objects and scalar values travel as full snapshots. No separate patch command or permission is needed.

The store keeps the complete confirmed value. Each renderer applies a patch only to its exact base version. A missed update triggers a shared authorized snapshot read. Late or duplicate versions cannot overwrite newer data. The [Pulse smoke script](../examples/pulse/tests/smoke.js) checks that a vote changes only `count` on the wire and that both windows display it.

## Read a live snapshot

Use a live handle when a view should only show values confirmed by Blood.

```js
const rows = capillary.state("transactions").live();
await rows.ready;
const stop = rows.subscribe(renderTable, showError);
exportButton.onclick = () => exportRows(rows.current ?? []);

// When the table unmounts, other consumers can keep using the handle.
stop();
// When the last consumer leaves, release the snapshot and all listeners.
rows.dispose();
```

The first handle starts listening and issues one authorized read. `ready` resolves when the read completes, even if the key is unpublished. A publication that arrives first takes effect immediately. Older or duplicate versions cannot replace it. Until the first value, `current` is `undefined` and `version` is zero. Published `null` is a value.

Reading `current` is synchronous and sends no request. All consumers see the same deeply frozen object until the next publication. Use `structuredClone(rows.current)` if you need a mutable copy. Each `subscribe` immediately replays the current value if one exists, then delivers subsequent versions. A thrown exception or rejected promise goes to that subscriber's error callback, which defaults to `console.error`.

An initial read failure rejects `ready`, reports the error to current subscribers and closes the handle. Calling `dispose()` twice is safe. Disposal clears the snapshot, rejects a pending `ready` with `cancelled` and ignores late replies. The page also disposes handles on `pagehide`. Create a fresh handle after reload.

## Batch commands

```js
const [changed, current] = await capillary.batch([["change", 1], ["read"]]);
if (changed.ok && current.ok) console.log(current.value);
```

A single request holds 1–64 command tuples and fits the existing 1 MiB request budget. Blood authorizes the entire list against the sending window before invoking any handler. Native methods and nested batches are forbidden. A transport, preflight or combined output failure rejects the promise.

Handlers run sequentially. A handler failure returns an entry with `ok: false` and an `error` object. Other handlers still run. Effects from successful handlers are collected in order. The batch has no rollback for application mutations, I/O or earlier handler calls if a later output exceeds a limit. Use a dedicated Blood command and a database transaction for atomic writes.

### Automatically batch independent reads

Create a reader with the names of independent, side-effect-free app commands granted to this window. For example, a ledger can fetch two account balances in one request.

```js
const read = capillary.reader(["balance", "count"]);
const [checking, savings, total] = await Promise.all([
  read("balance", "checking"),
  read("balance", "savings"),
  read("count"),
]);
```

Each reader captures payloads at call time and flushes at the next microtask. Calls queued together share one request per group of up to 64, in call order. Each promise resolves to its own value or rejects with its handler's `CapillaryError`. Use `Promise.allSettled` to inspect partial results.

The list restricts that reader only. Blood still checks the sending window's grants for the entire group before running any handler. A name outside the list or an invalid payload rejects locally. The 1 MiB encoded request limit applies to the whole group. Size, authorization and transport failures reject every call in that group without retries.

The framework cannot infer whether your handlers modify state. Keep writes and dependent calls out of readers. Ordinary `capillary.invoke` sends immediately and can overtake queued reads. Await a write before scheduling reads that depend on it, or use an explicit ordered batch.

Run `capillary types --window main` to restrict the reader's command names, arguments and results to that window's declarations. Manifest `scalarReads` take no arguments and return a boolean or number. Regenerate declarations after changing grants.

Both explicit batches and readers run each ordinary handler in order, including repeated calls. When the host exposes a fast scalar getter and the entire group reads that same field without arguments, one authorized scalar read supplies every result. Mixed groups still go through batch preflight.

If every payload is omitted or null, the SDK sends the command names together as one string. For example, `await capillary.batch([["read"], ["reset"], ["read"]])` runs both reads, one on each side of the reset. Blood checks every grant before executing the first command. A group with any non-null argument uses the original array format, which the host continues to accept for all batches. Rebuild the app to update the bundled renderer and host together.

For groups of two or more ordinary calls, the internal `cap.values` transport sends the values and a list of failed positions. The renderer restores each result's `ok` flag. A successful handler can return any JSON value, even an object that looks like an error. The host still accepts `cap.batch` and returns its original reply format for older clients and single-call groups. The 4 MiB response limit still includes the per-command envelopes when checking the batch budget.

Try this in Counter to see how a failed command affects the next read.

```js
const [reset, invalid, current] = await capillary.batch([
  ["reset"], ["change", 3], ["read"]
]);
console.log(reset.value, invalid.error.code, current.value); // 0, "invalid_argument", 0
```

## Routes and local services

Run `capillary modules` in a project to copy optional ES modules into the frontend. Load them from a local module script. No global service container is installed.

```js
import {scope, router} from "./capillary-modules/application.js";
const services = scope({
  rows: () => capillary.state("transactions"),
  table: get => ({show: () => get("rows").subscribe(renderTable)}),
});
const routes = router({
  table: () => services.get("table").show(),
  help: () => { document.querySelector("aside").hidden = false;
                return () => { document.querySelector("aside").hidden = true; }; },
}, "table");
addEventListener("pagehide", () => { routes.dispose(); services.dispose(); });
```

Factories run synchronously on first use. A scope rejects dependency cycles and disposes constructed services in reverse order. Each route can return a cleanup function. The router listens to hash changes, falls back to the declared default and rejects unknown programmatic destinations. Use `routes.navigate("help")` to switch views. Keep permissions in Blood. Routes only select local UI.
