export type Message = { text: string } | { binary: Uint8Array };
type Job = { id: string; endpoint: string };
export type Status =
  | { state: "idle" }
  | { state: "waiting"; id: string }
  | (Job & { state: "queued" | "running" | "retrying" | "cancelling" | "cancelled" })
  | (Job & { state: "failed"; error: string })
  | (Job & { state: "succeeded"; message: Message | null });

export function submit(): Promise<Status>;
export function status(): Promise<Status>;
