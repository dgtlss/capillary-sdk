import assert from "node:assert/strict";
import { createPdf, createPdfAsync } from "../renderer/index.js";

// Adapt Node threads to the browser worker API and exercise the actual module.
import { Worker as Thread } from "node:worker_threads";
const boot = `
    import { parentPort, workerData } from "node:worker_threads";
    globalThis.self = { postMessage: (...args) => parentPort.postMessage(...args) };
    await import(workerData);
    parentPort.on("message", data => self.onmessage({ data }));
`;
globalThis.Worker = class extends Thread {
    constructor(url, options) {
        assert.equal(options.type, "module");
        super(new URL("data:text/javascript," + encodeURIComponent(boot)), { workerData: url.href });
        this.on("message", data => this.onmessage({ data }));
        this.on("error", error => this.onerror(error));
    }
};

const input = "Test (quote) \\ path\r\nline\t2\fNext";
const options = { paper: "Letter" };
const bytes = createPdf(input, options);
const decode = bytes => new TextDecoder().decode(bytes);
const pdf = decode(bytes);
assert.ok(pdf.startsWith("%PDF-1.4\n"));
assert.ok(pdf.includes("(Test \\(quote\\) \\\\ path) Tj T*\n(line    2) Tj T*"));
assert.ok(pdf.includes("/Count 2 /Kids [4 0 R 6 0 R]"));
assert.ok(pdf.includes("/MediaBox [0 0 612 792]"));
const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)[1]);
const entries = pdf.slice(xref).split("\n");
assert.equal(entries[0], "xref");
assert.equal(entries[1], "0 8");
for (let i = 1; i <= 7; i++) {
    const offset = Number(entries[i + 2].slice(0, 10));
    assert.ok(pdf.slice(offset).startsWith(i + " 0 obj\n"));
}
const streams = [...pdf.matchAll(/\/Length (\d+) >>\nstream\n([\s\S]*?)endstream/g)];
assert.equal(streams.length, 2);
for (const [, length, stream] of streams) assert.equal(stream.length, Number(length));
assert.match(decode(createPdf("x".repeat(76))), /\(x{75}\) Tj T\*\n\(x\) Tj/);
assert.match(decode(createPdf("row\n".repeat(49))), /\/Count 2 /);
assert.throws(() => createPdf("€"), /ASCII/);
assert.throws(() => createPdf("\f".repeat(500)), /500 pages/);
assert.throws(() => createPdf("", { fontSize: 0 }), RangeError);
assert.deepEqual(await createPdfAsync(input, options), bytes);
await assert.rejects(createPdfAsync(input, { paper: "A3" }), /Letter/);
