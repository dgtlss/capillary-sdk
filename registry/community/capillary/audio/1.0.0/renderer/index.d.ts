export interface WavOptions {
    sampleRate: number;
    channels?: 1 | 2;
    gain?: number;
    normalize?: boolean;
}

export interface PCMLevels {
    frames: number;
    peak: number[];
    rms: number[];
}

export declare function analyzePCM(samples: Float32Array, channels?: 1 | 2): PCMLevels;
export declare function encodeWav(samples: Float32Array, options: WavOptions): Uint8Array<ArrayBuffer>;
export declare function encodeWavAsync(samples: Float32Array, options: WavOptions): Promise<Uint8Array<ArrayBuffer>>;
