export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, string | number | boolean | null>;

export interface LogEntry {
    time: string;
    level: LogLevel;
    message: string;
    fields: LogFields;
}

export interface LoggerOptions {
    level?: LogLevel;
    capacity?: number;
    redact?: readonly string[];
}

export interface Logger {
    debug(message: string, fields?: LogFields): boolean;
    info(message: string, fields?: LogFields): boolean;
    warn(message: string, fields?: LogFields): boolean;
    error(message: string, fields?: LogFields): boolean;
    entries(): LogEntry[];
    toJSONLines(): string;
    clear(): void;
}

export declare function createLogger(options?: LoggerOptions): Logger;
