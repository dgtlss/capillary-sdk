import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { documents } from "../renderer/index.js";

const db = new DatabaseSync(":memory:");
const desktop = { sqlite: {
  async query(sql, params = []) {
    return db.prepare(sql).all(...params);
  },
} };

try {
  await assert.rejects(documents("", desktop), TypeError);
  const drafts = await documents("notes' drafts", desktop);
  const archived = await documents("archive", desktop);
  const id = "a'); DROP TABLE capillary_documents; --";
  await drafts.set(id, { text: "Café", tags: [1, true] });
  assert.deepEqual(await drafts.get(id), { text: "Café", tags: [1, true] });
  assert.equal(await archived.get(id), undefined);
  await archived.set(id, 42);
  await drafts.set(id, null);
  assert.equal(await drafts.get(id), null);
  await assert.rejects(drafts.set(id, undefined), TypeError);
  await assert.rejects(drafts.remove(""), TypeError);
  await drafts.remove(id);
  assert.equal(await drafts.get(id), undefined);
  assert.equal(await archived.get(id), 42);
} finally {
  db.close();
}
