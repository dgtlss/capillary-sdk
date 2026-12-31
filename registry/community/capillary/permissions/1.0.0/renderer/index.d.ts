export type PermissionStatus = "allowed" | "blocked" | "unknown" | "unavailable";

export interface PermissionDefinition<Id extends string = string> {
    readonly id: Id;
    readonly label: string;
    readonly purpose: string;
    readonly read: () => PermissionStatus | Promise<PermissionStatus>;
    readonly set?: (allowed: boolean) => void | Promise<void>;
}

export interface PermissionState<Id extends string = string> {
    readonly id: Id;
    readonly label: string;
    readonly purpose: string;
    readonly status: PermissionStatus;
    readonly pending: "checking" | "changing" | null;
    readonly error: "check-failed" | "change-failed" | null;
    readonly managed: boolean;
    readonly editable: boolean;
}

export interface Permissions<Id extends string = string> {
    snapshot(): readonly PermissionState<Id>[];
    refresh(): Promise<readonly PermissionState<Id>[]>;
    set(id: Id, allowed: boolean): Promise<PermissionState<Id>>;
    mount(container: HTMLElement): () => void;
}

export declare function createPermissions<Id extends string>(
    definitions: readonly PermissionDefinition<Id>[]
): Permissions<Id>;
