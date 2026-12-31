import { processImage } from "./index.js";

self.onmessage = ({ data }) => {
    try {
        const result = processImage(...data);
        self.postMessage({ result }, [result.data.buffer]);
    } catch (error) {
        self.postMessage({ error: error.message });
    }
};
