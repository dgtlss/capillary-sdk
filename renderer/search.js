// Installed only for applications that declare the search engine.
((metadata) => {
  "use strict";
  metadata.search = name => {
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9._-]{0,56}$/.test(name) ||
        name === "cap" || name.startsWith("cap.")) {
      throw new TypeError("Invalid search index name.");
    }
    const call = (method, data) => globalThis.capillary.invoke(name + "." + method, data);
    return Object.freeze({
      index: documents => call("index", documents),
      remove: id => call("remove", id),
      query: (text, {limit = 20, fuzzy = false} = {}) => call("query", {text, limit, fuzzy}),
      async update(documents, {batchSize = 128, signal} = {}) {
        if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1024)
          throw new RangeError("Expected a batch size between 1 and 1024.");
        const check = () => {
          if (signal?.aborted) throw signal.reason ?? new DOMException("Update aborted", "AbortError");
        };
        check();
        const encoder = new TextEncoder();
        let batch = [], bytes = 2, count;
        const flush = async () => {
          count = await call("index", batch);
          batch = [];
          bytes = 2;
          await new Promise(resolve => setTimeout(resolve, 0));
          check();
        };
        for await (const document of documents) {
          check();
          const size = encoder.encode(JSON.stringify(document)).length;
          if (batch.length && bytes + size + 1 > 1048576) await flush();
          bytes += size + (batch.length ? 1 : 0);
          batch.push(document);
          if (batch.length === batchSize) await flush();
        }
        check();
        return batch.length || count === undefined ? call("index", batch) : count;
      },
    });
  };
})
