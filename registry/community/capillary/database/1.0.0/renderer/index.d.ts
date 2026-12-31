export type Scalar = string | number | boolean | null;
export type Operation = { name: string; args?: readonly Scalar[] };
export type Result = { rows: Record<string, Scalar>[] } | { affected: number };

export function run(name: string, ...args: Scalar[]): Promise<Result>;
export function batch(operations: readonly Operation[], options?: { atomic?: boolean }): Promise<Result[]>;
