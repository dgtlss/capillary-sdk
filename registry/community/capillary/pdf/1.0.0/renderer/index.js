function checkText(text) {
    if (typeof text !== "string") throw new TypeError("Expected PDF text");
    if (text.length > 500000) throw new RangeError("PDF text exceeds 500,000 characters");
    if (/[^\x20-\x7e\t\r\n\f]/.test(text)) throw new TypeError("Expected printable ASCII text");
}

function paginate(text, columns, rows) {
    const pages = [[]];
    function nextPage() {
        if (pages.length === 500) throw new RangeError("PDF exceeds 500 pages");
        pages.push([]);
    }
    for (const [index, section] of text.replace(/\r\n?/g, "\n").split("\f").entries()) {
        if (index) nextPage();
        for (const line of section.split("\n")) {
            const expanded = line.replace(/\t/g, "    ");
            let offset = 0;
            do {
                if (pages[pages.length - 1].length === rows) nextPage();
                pages[pages.length - 1].push(expanded.slice(offset, offset + columns));
                offset += columns;
            } while (offset < expanded.length);
        }
    }
    return pages;
}

export function createPdf(text, { paper = "A4", fontSize = 11, margin = 48 } = {}) {
    checkText(text);
    if (paper !== "A4" && paper !== "Letter") throw new RangeError("Expected A4 or Letter");
    if (!Number.isInteger(fontSize) || fontSize < 6 || fontSize > 36) {
        throw new RangeError("Expected a font size from 6 to 36 points");
    }
    if (!Number.isInteger(margin) || margin < 0 || margin > 200) {
        throw new RangeError("Expected margins from 0 to 200 points");
    }
    const [width, height] = paper === "A4" ? [595, 842] : [612, 792];
    const leading = Math.ceil(fontSize * 1.3);
    const columns = Math.floor((width - 2 * margin) / (fontSize * 0.6));
    const rows = Math.floor((height - 2 * margin) / leading);
    const pages = paginate(text, columns, rows);

    // All PDF syntax and content are ASCII. Each code unit is exactly one byte.
    const parts = ["%PDF-1.4\n"];
    const offsets = [];
    let length = parts[0].length;
    function object(body) {
        offsets.push(length);
        const part = `${offsets.length} 0 obj\n${body}\nendobj\n`;
        parts.push(part);
        length += part.length;
    }
    object("<< /Type /Catalog /Pages 2 0 R >>");
    const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
    object(`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
    object("<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
    pages.forEach((page, i) => {
        object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
            `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
        const lines = page.map(line => "(" + line.replace(/[()\\]/g, "\\$&") + ") Tj T*");
        const stream = `BT\n/F1 ${fontSize} Tf\n${leading} TL\n${margin} ${height - margin - fontSize} Td\n` +
            lines.join("\n") + "\nET\n";
        object(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
    });
    const size = offsets.length + 1;
    parts.push(`xref\n0 ${size}\n0000000000 65535 f \n`);
    for (const offset of offsets) parts.push(String(offset).padStart(10, "0") + " 00000 n \n");
    parts.push(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`);
    return new TextEncoder().encode(parts.join(""));
}

export async function createPdfAsync(text, options = {}) {
    checkText(text);
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    try {
        return await new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => {
                if (data.error) reject(new Error(data.error));
                else resolve(data.result);
            };
            worker.onerror = event => reject(new Error(event.message || "Worker failed"));
            worker.onmessageerror = () => reject(new Error("Invalid worker response"));
            worker.postMessage([text, options]);
        });
    } finally {
        worker.terminate();
    }
}
