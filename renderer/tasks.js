    tasks: (() => {
      const limits = /* TASK_LIMITS */;
      const width = Math.min(limits.workers, limits.maxThreads);
      const indexes = new WeakMap();
      const invalid = message => new CapillaryError("invalid_argument", message);
      async function dispose(ids) {
        // WebView2 only accepts 64 outstanding messages per document.
        let error;
        for (let i = 0; i < ids.length; i += width) {
          await Promise.all(ids.slice(i, i + width).map(id =>
            invoke("cap.compute.close", id).catch(cause => { error ??= cause; })));
        }
        if (error) throw error;
      }

      // A group has a single deadline and abort signal. Wait for every lane
      // to settle before disposing any shards a late poll might have produced.
      function group(options, work) {
        const controller = new AbortController();
        const { signal } = controller;
        let failure, finished = false;
        const stop = error => {
          if (finished || signal.aborted) return;
          failure = error;
          controller.abort();
        };
        const cancel = () => stop(new CapillaryError("cancelled", "Task cancelled."));
        const check = () => { if (signal.aborted) throw failure; };
        const run = async () => {
          const { signal: external, priority = "normal", onProgress, concurrency = width } = options;
          if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16 ||
              !["low", "normal", "high"].includes(priority) ||
              (onProgress !== undefined && typeof onProgress !== "function")) {
            throw invalid("Invalid task options.");
          }
          let last = -1;
          const progress = n => {
            check();
            if (n > last) { last = n; onProgress?.(n); }
            check();
          };
          if (external?.aborted) cancel();
          external?.addEventListener("abort", cancel, { once: true });
          const timer = setTimeout(() => stop(new CapillaryError("timeout", "Task deadline exceeded.")), limits.timeoutMs);
          // File.text() and native filesystem reads cannot be interrupted.
          // Ignore a late result without delaying cancellation of other lanes.
          const read = promise => new Promise((resolve, reject) => {
            const abort = () => reject(failure);
            if (signal.aborted) abort();
            else signal.addEventListener("abort", abort, { once: true });
            Promise.resolve(promise).then(resolve, reject)
              .finally(() => signal.removeEventListener("abort", abort));
          });
          const pending = [];
          try {
            // Return the cancellable promise before the first progress event.
            await Promise.resolve();
            check();
            const parallel = async (count, lane) => {
              const lanes = Math.min(width, concurrency, count);
              const jobs = Array.from({ length: lanes }, async (_, i) => {
                try { await lane(i, lanes); }
                catch (error) { stop(error); }
              });
              await Promise.all(jobs);
              check();
            };
            const submit = (name, data) => {
              check();
              return api.compute(name, data, { priority, signal });
            };
            const result = await work({ parallel, submit, progress, check, read, pending });
            progress(100);
            return result;
          } catch (error) {
            stop(error);
            await dispose(pending).catch(() => {});
            throw failure;
          } finally {
            finished = true;
            clearTimeout(timer);
            external?.removeEventListener("abort", cancel);
          }
        };
        return Object.assign(run(), { cancel });
      }

      function indexFiles(options) {
        return group(options, async ({ parallel, submit, progress, check, read, pending }) => {
          const { directory } = options;
          let files;
          if (typeof directory === "string") {
            const names = await read(api.fs.list(directory));
            const prefix = directory === "." || !directory ? "" : directory + "/";
            files = names.map(name => ({ name, text: () => api.fs.read(prefix + name) }));
          } else {
            if (!directory || !Number.isInteger(directory.length) || directory.length < 0 || directory.length > 4096)
              throw invalid("Expected an app directory or up to 4096 files.");
            files = Array.from(directory);
          }
          check();
          if (files.length > 4096) throw invalid("Expected up to 4096 files.");
          const names = new Set();
          for (const file of files) {
            const name = file?.webkitRelativePath || file?.name;
            if (!name || typeof name !== "string" || typeof file?.text !== "function" || names.has(name) ||
                file.size > 262144) throw invalid("Expected distinct text files up to 256 KiB each.");
            names.add(name);
          }
          const paths = Array.from(names);
          const utf8 = encoder ??= new TextEncoder();
          if (paths.some(path => utf8.encode(path).length > 256))
            throw invalid("File names must fit in 256 UTF-8 bytes.");
          const shards = [];
          let completed = 0, work = 0, memory = 0;
          const bytes = value => utf8.encode(JSON.stringify(value)).length;
          progress(0);
          await parallel(Math.max(1, files.length), async (lane, lanes) => {
            const start = Math.floor(lane * files.length / lanes);
            const end = Math.floor((lane + 1) * files.length / lanes);
            let docs = [], size = 2, first = start;
            const flush = async () => {
              work += size;
              memory += size * 33 + 4096;
              if (work > limits.maxWork) throw new CapillaryError("work_limit", "Index work budget exceeded.");
              if (memory > limits.maxMemoryBytes) throw new CapillaryError("memory_limit", "Index memory budget exceeded.");
              const id = await submit("indexFiles", docs);
              pending.push(id);
              shards.push({ id, first });
              completed += docs.length;
              progress(Math.floor(99 * completed / Math.max(1, files.length)));
              first += docs.length;
              docs = [];
              size = 2;
            };
            for (let i = start; i < end; i++) {
              check();
              const text = await read(files[i].text());
              check();
              if (typeof text !== "string") throw invalid("A file disappeared during indexing.");
              if (text.length > 262144 || utf8.encode(text).length > 262144)
                throw invalid("Expected a text file up to 256 KiB.");
              const doc = { id: paths[i], title: paths[i], text };
              const length = bytes(doc);
              if (length + 2 > limits.maxInputBytes) throw new CapillaryError("too_large", "File exceeds the input limit.");
              if (docs.length && (docs.length >= 256 || size + 1 + length > Math.min(limits.maxInputBytes, 262144)))
                await flush();
              size += length + (docs.length ? 1 : 0);
              docs.push(doc);
            }
            await flush();
          });
          shards.sort((a, b) => a.first - b.first);
          let closing;
          const index = Object.freeze({
            count: files.length,
            search: (text, options = {}) => search({ ...options, index, text }),
            close() {
              indexes.delete(index);
              return closing ??= dispose(pending).catch(error => {
                closing = undefined;
                throw error;
              });
            },
          });
          indexes.set(index, shards);
          return index;
        });
      }

      function search(options) {
        return group(options, async ({ parallel, submit, progress }) => {
          const { index, text, limit = 20, fuzzy = false } = options;
          const shards = indexes.get(index);
          if (!shards) throw new CapillaryError("unknown_index", "This index is closed or unavailable.");
          if (typeof text !== "string" || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
              typeof fuzzy !== "boolean") throw invalid("Invalid search query.");
          let completed = 0;
          const hits = [];
          progress(0);
          await parallel(shards.length, async (lane, lanes) => {
            for (let i = lane; i < shards.length; i += lanes) {
              const matches = await submit("search", [shards[i].id, { text, limit, fuzzy }]);
              for (const hit of matches) hits.push({ hit, i });
              hits.sort((a, b) => b.hit.score - a.hit.score || a.i - b.i);
              if (hits.length > limit) hits.length = limit;
              progress(Math.floor(99 * ++completed / shards.length));
            }
          });
          return hits.map(({hit}) => hit);
        });
      }

      return Object.freeze({
        run(name, input = {}, options = {}) {
          if (name === "indexFiles") return indexFiles({ ...input, ...options });
          if (name === "search") return search({ ...input, ...options });
          if (name === "sumBytes") return api.compute(name, input?.buffer, { ...input, ...options });
          return api.compute(name, input, options);
        },
      });
    })(),
