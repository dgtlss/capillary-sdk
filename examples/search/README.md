# Fieldbook

Run `capillary dev` here to try full-text search across a notebook of coastal observations. Search for `tide harbour` to require both words. Turn on **Match typos** and try `harbuor`. Add a note and remove a result to see the index change.

The default notebook lives in memory. For manual snapshots, launch with `CAP_SEARCH_DIR` set to an existing, private, absolute directory. On macOS or Linux you can try a fresh directory with these commands.

```sh
export CAP_SEARCH_DIR="$(mktemp -d)"
capillary dev
```

**Save index** replaces `fieldbook.idx` in that directory. **Reload** discards unsaved edits and reopens the last snapshot. The next launch with the same directory loads the saved notebook. A damaged snapshot leaves the original file untouched and opens an in-memory sample.

Run `capillary test` and `capillary smoke` to exercise the engine and the webview. Smoke uses a temporary directory.
