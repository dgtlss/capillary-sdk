# Native full-text search

Blood owns the documents and an inverted index. A query intersects the shortest posting list with the other lists and returns only the best matches and their text snippets. The index stays in app state across renderer reloads and can be shared by multiple windows.

Try [Fieldbook](../examples/search/README.md) from the SDK checkout.

```sh
./capillary test examples/search
./capillary smoke examples/search
./capillary dev examples/search
```

## Connect a window

Add `"engines": ["search"]` to the top level of `capillary.json`. Add `Dep { name: "search" }` to the app's dependencies in `src/package.blood`. The CLI stages the Blood package and installs the renderer API for this app.

Put the index in app state and grant only the necessary commands to each window. For example, a second window could have just `"documents.query"`. The app can index trusted documents directly in Blood and omit both mutation commands.

```blood
namespace app

pub struct State { documents: search.Index = search.Index.new() }
pub fn start() -> State { State {} }

pub fn configure() -> capillary.App {
    capillary.App {
        windows: [capillary.Window {
            title: "Documents"
            commands: ["documents.index", "documents.query", "documents.remove"]
        }]
    }
}

pub fn handle(mut state: State, req: capillary.Request, mut ui: capillary.UI) -> capillary.Reply
    fails { std.json.Bad, search.Invalid } {
    if req.kind != .Invoke { return capillary.empty() }
    match req.name {
        "documents.index" => capillary.ok(state.documents.index(req.decode<Vec<search.Document>>()?)?)
        "documents.remove" => capillary.ok(state.documents.remove(req.decode<str>()?))
        "documents.query" => capillary.ok(state.documents.query(req.decode<search.Query>()?)?)
        _ => capillary.unknown()
    }
}
```

The renderer name is the command prefix. Use a Capillary identifier of up to 57 characters, excluding `cap` and `cap.*`. Creating the client grants no permissions. The bridge checks each command against the calling window. Keep separate indexes for different access levels if search results could disclose private content.

```js
const documents = capillary.search("documents");
await documents.index([
  {id: "a", title: "Invoices", text: "Customer invoices for June"},
  {id: "b", text: "Customer receipts for June"}
]);
const hits = await documents.query("customer invoices");
const similar = await documents.query("custmoer invoices", {fuzzy: true, limit: 5});

for (const hit of hits) {
  const item = document.createElement("li");
  for (const part of hit.highlights) {
    const node = document.createElement(part.match ? "mark" : "span");
    node.textContent = part.text;
    item.append(node);
  }
  document.querySelector("ol").append(item);
}

await documents.index([{id: "a", text: "Customer invoices for July"}]);
await documents.remove("b");
```

Each hit has a string `id`, a string `title`, a numeric `score` and an array of plain-text `highlights`. Render titles and snippets with `textContent`. The snippet surrounds the first body match and falls back to the title. A match outside the excerpt can still affect ranking.

## Updates and limits

- `index(documents)` validates one batch, replaces entire documents by ID and returns the total document count. The last duplicate in a batch wins. `remove(id)` returns whether the document existed. Removing a document drops its postings and frees its row for reuse.
- Supply a nonempty string ID of at most 256 UTF-8 bytes, an optional title up to 1,024 bytes and a text string up to 262,144 bytes. The serialized request must fit the standard 1 MiB bridge limit.
- For background imports use `await documents.update(source, {batchSize: 128, signal})` with a sync or async iterable. The client splits batches by encoded size and document count, waits for each reply and yields between batches. Choose 1–1,024 documents per batch. Aborting stops further submissions. Completed batches stay committed and an in-flight command can finish.
- Each individual command runs synchronously in the app handler. For large local data sources, build the index in Blood to avoid transferring the whole corpus through JSON. Set an app-specific quota if a window may add unbounded content.

## Matching and ranking

Queries default to 20 hits, with a limit of 1–100. Supply up to 512 UTF-8 bytes and eight distinct terms. Words are runs of Unicode letters and numbers, compared using simple Unicode lowercase. Punctuation separates words. Document words longer than 96 bytes are skipped and oversized query words are rejected. There is no stemming, accent stripping, normalization or phrase syntax. Empty queries return no hits.

All distinct terms must match. Each title occurrence contributes four points and each body occurrence contributes one, capped at seven per term. An exact word scores eight times that amount. With `fuzzy: true`, words of at least three Unicode scalars also accept one insertion, deletion, substitution or adjacent transposition. Only the highest score per query term counts. Ties follow internal row order. Fuzzy matching scans the vocabulary and rejects terms with more than 32 alternatives. The cost grows with vocabulary size.

## Save and reopen

The [Fieldbook handler](../examples/search/src/main.blood) demonstrates file access through `needs { std.sys.Fs }`. Resolve a path in a trusted, private directory in Blood. Expose separate app commands only if the window should control when to save or reload. The search client has no file APIs.

```blood
state.documents.save(path)?
let restored = search.load(path)?
state.documents = move restored
```

Saving atomically replaces the snapshot with a versioned file containing the documents and sorted posting lists. Loading checks the header, checksum, document IDs and posting bounds, then rebuilds the ID lookup and free rows without re-tokenizing the documents. Handle `std.sys.IoError` and `search.Invalid` before replacing a live index. The checksum detects accidental damage. Files contain plaintext and should come from a trusted source. Snapshots use a whole-file JSON payload, so allow extra memory for encoding and decoding and coordinate writers in the app.

## Reproduce the benchmark

With Blood 0.0.26 on your PATH, run `python3 tests/search_benchmark.py` from the repository root. The [release benchmark](../tests/search/main.blood) generates one million short records in 1,000 batches. Each record has a customer title, an account and branch number, and a payment description. On an Apple M5, generation and indexing took 322 ms in one run.

| Query | Matching records | Median | p95 |
| --- | ---: | ---: | ---: |
| `customer account3024` | 100 | 0.009 ms | 0.009 ms |
| `customer invoices` | 250,000 | 0.993 ms | 1.104 ms |
| `payment` | 1,000,000 | 2.359 ms | 2.658 ms |
| `custmoer invoices` with fuzzy matching | 250,000 | 2.389 ms | 2.488 ms |

Each row measures 100 warm in-process queries after five warmups, including ranking and construction of 20 highlighted hits. The timings exclude JSON, IPC, webview rendering and disk access. All four cases met the 10 ms goal on this workload. Long documents, larger vocabularies and different hardware can change the result.
