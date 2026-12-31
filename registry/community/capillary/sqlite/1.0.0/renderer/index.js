// A JSON document store in the app database. Bind all caller-supplied values.
export async function documents(collection, desktop = capillary) {
  if (typeof collection !== "string" || !collection) throw new TypeError("Expected a collection name");
  const query = (sql, params) => desktop.sqlite.query(sql, params);
  await query("CREATE TABLE IF NOT EXISTS capillary_documents (collection TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(collection, id))");
  function key(id) {
    if (typeof id !== "string" || !id) throw new TypeError("Expected a document ID");
    return [collection, id];
  }
  return Object.freeze({
    async set(id, value) {
      const body = JSON.stringify(value);
      if (body === undefined) throw new TypeError("Expected a JSON value");
      await query("INSERT INTO capillary_documents(collection, id, body) VALUES (?, ?, ?) ON CONFLICT(collection, id) DO UPDATE SET body = excluded.body", [...key(id), body]);
    },
    async get(id) {
      const rows = await query("SELECT body FROM capillary_documents WHERE collection = ? AND id = ?", key(id));
      return rows.length ? JSON.parse(rows[0].body) : undefined;
    },
    async remove(id) {
      await query("DELETE FROM capillary_documents WHERE collection = ? AND id = ?", key(id));
    },
  });
}
