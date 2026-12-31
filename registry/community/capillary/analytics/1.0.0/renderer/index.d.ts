export interface Analytics<EventName extends string> {
    readonly enabled: boolean;
    optIn(): void;
    optOut(): void;
    track(name: EventName): boolean;
    snapshot(): Record<EventName, number>;
    reset(): void;
}

export declare function createAnalytics<EventName extends string>(
    events: readonly EventName[]
): Analytics<EventName>;
