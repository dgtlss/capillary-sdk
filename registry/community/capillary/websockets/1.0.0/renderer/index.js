function bytes(base64) {
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}

function decode(base64) {
  const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes(base64));
  const event = JSON.parse(json);
  if (event && Object.keys(event).length === 1) {
    if (typeof event.text === "string") return { text: event.text };
    if (typeof event.binary === "string") return { binary: bytes(event.binary) };
  }
  throw new Error("Invalid WebSocket message");
}

async function request(action) {
  const reply = await globalThis.capillary.process.run("capillary-jobs", action);
  const { state, id, kind, endpoint, error, base64 } = reply ?? {};
  if (state === "idle") return { state };
  if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id))
    throw new Error("Invalid capillary-jobs response");
  if (state === "waiting") return { state, id };
  if (kind !== "socket" || typeof endpoint !== "string")
    throw new Error("Expected a socket job");
  const job = { state, id, endpoint };
  if (state === "succeeded") {
    // The helper omits the payload for results larger than its desktop limit.
    if (base64 === undefined && reply.bytes > 65536) return { ...job, message: null };
    if (typeof base64 !== "string") throw new Error("Missing WebSocket result");
    return { ...job, message: decode(base64) };
  }
  if (state === "failed") return { ...job, error: error ?? "WebSocket job failed" };
  if (["queued", "running", "retrying", "cancelling", "cancelled"].includes(state)) return job;
  throw new Error("Unknown WebSocket job state");
}

export function submit() {
  return request("submit");
}

export function status() {
  return request("status");
}
