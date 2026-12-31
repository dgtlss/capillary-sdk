/// <reference path="../../renderer/capillary.d.ts" />
/// <reference path="../../renderer/search.d.ts" />
export {};

if (capillary.search) {
  const documents = capillary.search("documents");
  const count: Promise<number> = documents.index([{id: "1", text: "note"}]);
  const matches: Promise<CapillarySearchHit[]> = documents.query("word", {limit: 2, fuzzy: true});
  const deleted: Promise<boolean> = documents.remove("1");
  documents.update([], {batchSize: 32, signal: new AbortController().signal});
  // @ts-expect-error document IDs must be strings
  documents.index([{id: 1, text: "bad"}]);
  // @ts-expect-error directories belong to the Blood host
  documents.save("/tmp/notes");
}
