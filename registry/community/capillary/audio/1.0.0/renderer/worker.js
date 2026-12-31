import { encodeWav } from "./index.js";

self.onmessage = ({ data }) => {
    try {
        const result = encodeWav(...data);
        self.postMessage({ result }, [result.buffer]);
    } catch (error) {
        self.postMessage({ error: error.message });
    }
};
