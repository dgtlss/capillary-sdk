import { createPdf } from "./index.js";

self.onmessage = ({ data }) => {
    try {
        const result = createPdf(...data);
        self.postMessage({ result }, [result.buffer]);
    } catch (error) {
        self.postMessage({ error: error.message });
    }
};
