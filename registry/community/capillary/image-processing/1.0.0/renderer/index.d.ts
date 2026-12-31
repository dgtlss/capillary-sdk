export interface RGBAImage {
    width: number;
    height: number;
    data: Uint8ClampedArray<ArrayBuffer>;
}

export interface ImageOptions {
    crop?: { x: number; y: number; width: number; height: number };
    width?: number;
    height?: number;
    grayscale?: boolean;
}

export declare function processImage(image: RGBAImage, options?: ImageOptions): RGBAImage;
export declare function processImageAsync(image: RGBAImage, options?: ImageOptions): Promise<RGBAImage>;
