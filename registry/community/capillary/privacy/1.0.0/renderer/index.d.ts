type Result<T> = T | Promise<T>;
export type Decision = "granted" | "denied" | "withdrawn";
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export interface ConsentRecord<Id extends string = string> {
    readonly id: Id;
    readonly version: string;
    readonly decision: Decision;
    readonly decidedAt: number;
}

export type ConsentState<Id extends string = string> = {
    readonly id: Id;
    readonly version: string;
} & (
    | { readonly status: "missing"; readonly record: null }
    | { readonly status: Decision | "outdated"; readonly record: ConsentRecord<Id> }
);

export interface Purpose<Id extends string = string> {
    readonly id: Id;
    readonly version: string;
    readonly read: () => Result<unknown>;
    readonly write: (record: ConsentRecord<Id>) => Result<void>;
}

export type Collection<Id extends string = string> = {
    readonly id: Id;
    readonly exportData: () => Result<JsonValue>;
    readonly deleteData: () => Result<number>;
} & (
    | { readonly retentionDays: number; readonly deleteBefore: (before: number) => Result<number> }
    | { readonly retentionDays?: never; readonly deleteBefore?: never }
);

export interface DataExport<Id extends string = string> {
    readonly schema: 1;
    readonly id: Id;
    readonly exportedAt: number;
    readonly data: JsonValue;
}

export interface Deletion<Id extends string = string> {
    readonly id: Id;
    readonly deleted: number;
    readonly before: number | null;
}

export interface Privacy<P extends string = string, C extends string = string> {
    consent<Id extends P>(id: Id): Promise<ConsentState<Id>>;
    decide<Id extends P>(id: Id, version: string, decision: Decision): Promise<ConsentRecord<Id>>;
    exportData<Id extends C>(id: Id): Promise<DataExport<Id>>;
    retention(id: C): { readonly days: number; readonly before: number } | null;
    purgeExpired<Id extends C>(id: Id, options: { readonly confirm: true }): Promise<Deletion<Id>>;
    deleteData<Id extends C>(id: Id, options: { readonly confirm: true }): Promise<Deletion<Id>>;
}

export declare function createPrivacy<P extends string = never, C extends string = never>(options: {
    readonly purposes?: readonly Purpose<P>[];
    readonly collections?: readonly Collection<C>[];
}): Privacy<P, C>;
