// Load as an ES module from your local frontend.
export async function batch(operations, { atomic = false } = {}) {
  const reply = await globalThis.capillary.process.run("capillary-db", { operations, atomic });
  if (reply.error) throw new Error(reply.error);
  return reply.results;
}

export async function run(name, ...args) {
  const [result] = await batch([{ name, args }]);
  return result;
}
