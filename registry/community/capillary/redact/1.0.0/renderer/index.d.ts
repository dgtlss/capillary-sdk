export type DiagnosticField = string | number | boolean | null;
export type Redacted = DiagnosticField | Redacted[] | { [key: string]: Redacted };
export type ErrorSummary = {
    kind: "Error" | "TypeError" | "RangeError" | "ReferenceError" | "SyntaxError" |
        "URIError" | "EvalError" | "AggregateError" | "DOMException" | "CapillaryError" | "Unknown";
    code: "forbidden" | "invalid_argument" | "too_large" | "storage" | "transport" |
        "protocol" | "range" | "busy" | "cancelled" | "settings" | null;
};

export interface RedactorOptions {
    fields?: readonly string[];
    labels?: readonly string[];
    maxDepth?: number;
    maxNodes?: number;
}

export interface Redactor {
    redact(value: unknown): Redacted;
    logFields(value: unknown): Record<string, DiagnosticField>;
    error(reason: unknown): ErrorSummary;
}

export declare function createRedactor(options?: RedactorOptions): Redactor;
