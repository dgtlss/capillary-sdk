export interface PdfOptions {
    paper?: "A4" | "Letter";
    fontSize?: number;
    margin?: number;
}

export declare function createPdf(text: string, options?: PdfOptions): Uint8Array<ArrayBuffer>;
export declare function createPdfAsync(text: string, options?: PdfOptions): Promise<Uint8Array<ArrayBuffer>>;
