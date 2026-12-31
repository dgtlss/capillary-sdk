export interface CrashReport {
    time: string;
    source: "manual" | "error" | "unhandledrejection";
    kind: "Error" | "TypeError" | "RangeError" | "ReferenceError" | "SyntaxError" |
        "URIError" | "EvalError" | "AggregateError" | "DOMException" | "Unknown";
    message?: string;
    stack?: string;
}

export interface CrashReporter {
    start(target?: EventTarget): void;
    stop(): void;
    capture(reason: unknown): void;
    reports(): CrashReport[];
    clear(): void;
}

export interface CrashReporterOptions {
    capacity?: number;
    includeDetails?: boolean;
}

export declare function createCrashReporter(options?: CrashReporterOptions): CrashReporter;
