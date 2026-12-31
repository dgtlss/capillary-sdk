function checkSize(width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width * height > 16777216) {
        throw new RangeError("Expected positive dimensions up to 16,777,216 pixels");
    }
}

function checkImage({ width, height, data }) {
    checkSize(width, height);
    if (!(data instanceof Uint8ClampedArray) || data.length !== width * height * 4) {
        throw new TypeError("Expected four clamped RGBA bytes per pixel");
    }
}

export function processImage(image, options = {}) {
    checkImage(image);
    const { crop = { x: 0, y: 0, width: image.width, height: image.height },
        width = crop.width, height = crop.height, grayscale = false } = options;
    checkSize(crop.width, crop.height);
    checkSize(width, height);
    if (!Number.isInteger(crop.x) || !Number.isInteger(crop.y) ||
        crop.x < 0 || crop.y < 0 || crop.x + crop.width > image.width ||
        crop.y + crop.height > image.height) {
        throw new RangeError("Crop must be inside the image");
    }
    if (typeof grayscale !== "boolean") throw new TypeError("Expected a boolean for grayscale");

    const source = image.data;
    const data = new Uint8ClampedArray(width * height * 4);
    const stride = image.width * 4;
    const resize = width !== crop.width || height !== crop.height;
    for (let y = 0; y < height; y++) {
        if (!resize) {
            const start = (y + crop.y) * stride + crop.x * 4;
            data.set(source.subarray(start, start + width * 4), y * width * 4);
            continue;
        }
        const sy = Math.min(crop.height - 1, Math.max(0, (y + 0.5) * crop.height / height - 0.5));
        const top = Math.floor(sy);
        const fy = sy - top;
        const row = (crop.y + top) * stride + crop.x * 4;
        for (let x = 0; x < width; x++) {
            const sx = Math.min(crop.width - 1, Math.max(0, (x + 0.5) * crop.width / width - 0.5));
            const left = Math.floor(sx);
            const fx = sx - left;
            const a = row + left * 4;
            const b = left + 1 < crop.width ? a + 4 : a;
            const c = top + 1 < crop.height ? a + stride : a;
            const d = c + b - a;
            // Weight by alpha so hidden RGB values cannot bleed into visible edges.
            const wa = (1 - fx) * (1 - fy) * source[a + 3];
            const wb = fx * (1 - fy) * source[b + 3];
            const wc = (1 - fx) * fy * source[c + 3];
            const wd = fx * fy * source[d + 3];
            const alpha = wa + wb + wc + wd;
            const out = (y * width + x) * 4;
            data[out + 3] = Math.round(alpha);
            if (data[out + 3] === 0) continue;
            for (let i = 0; i < 3; i++) {
                data[out + i] = Math.round((wa * source[a + i] + wb * source[b + i]
                    + wc * source[c + i] + wd * source[d + i]) / alpha);
            }
        }
    }
    if (grayscale) {
        for (let i = 0; i < data.length; i += 4) {
            const gray = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
            data[i] = data[i + 1] = data[i + 2] = gray;
        }
    }
    return { width, height, data };
}

export async function processImageAsync(image, options = {}) {
    checkImage(image);
    const copy = new Uint8ClampedArray(image.data);
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    try {
        return await new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => {
                if (data.error) reject(new Error(data.error));
                else resolve(data.result);
            };
            worker.onerror = event => reject(new Error(event.message || "Worker failed"));
            worker.onmessageerror = () => reject(new Error("Invalid worker response"));
            worker.postMessage([{ width: image.width, height: image.height, data: copy }, options], [copy.buffer]);
        });
    } finally {
        worker.terminate();
    }
}
