function operation({ name, args = [] }) {
  if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(name))
    throw new TypeError("Expected a statement name");
  if (!Array.isArray(args) || args.length > 128)
    throw new TypeError("Expected up to 128 arguments");
  const values = Array.from(args, value => {
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
    throw new TypeError("Expected a scalar argument. Pass large integers as strings.");
  });
  return { name, args: values };
}

export async function batch(operations, { atomic = false } = {}) {
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 64)
    throw new RangeError("Expected 1 to 64 operations");
  if (typeof atomic !== "boolean") throw new TypeError("Expected a boolean atomic option");
  const request = { operations: Array.from(operations, operation), atomic };
  const reply = await globalThis.capillary.process.run("capillary-db", request);
  if (typeof reply?.error === "string") throw new Error(reply.error);
  if (!Array.isArray(reply?.results) || reply.results.length !== request.operations.length ||
      !reply.results.every(item => Array.isArray(item?.rows) || Number.isSafeInteger(item?.affected)))
    throw new Error("Invalid capillary-db response");
  return reply.results;
}

export async function run(name, ...args) {
  const [result] = await batch([{ name, args }]);
  return result;
}
