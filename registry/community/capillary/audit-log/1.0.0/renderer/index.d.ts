export type AuditOutcome = "success" | "failure" | "denied";
export interface AuditEntry<EventName extends string = string, Reason extends string = string> {
    time: string;
    event: EventName;
    outcome: AuditOutcome;
    reason: Reason | null;
}

export interface AuditOptions<Reason extends string = string> {
    reasons?: readonly Reason[];
    capacity?: number;
    maxAgeMs?: number;
}

export interface AuditLog<EventName extends string = string, Reason extends string = string> {
    record(event: EventName, outcome: AuditOutcome, reason?: Reason | null): AuditEntry<EventName, Reason>;
    entries(): AuditEntry<EventName, Reason>[];
    restore(snapshot: unknown): void;
    prune(): number;
    toJSONLines(): string;
    clear(): void;
}

export declare function createAuditLog<EventName extends string, Reason extends string = never>(
    events: readonly EventName[], options?: AuditOptions<Reason>
): AuditLog<EventName, Reason>;
