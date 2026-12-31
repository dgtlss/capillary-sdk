import { createPrivacy, type Collection, type ConsentRecord } from "../renderer/index.js";

let saved: ConsentRecord<"history"> | null = null;
const privacy = createPrivacy({
    purposes: [{
        id: "history", version: "v1", read: () => saved,
        write: async record => { saved = record; }
    }],
    collections: [{
        id: "queries", exportData: () => [{ when: Date.now(), query: "tea" }],
        deleteData: async () => 0, retentionDays: 10, deleteBefore: before => Number(before > 0)
    }]
});
void privacy.decide("history", "v1", "withdrawn");
void privacy.exportData("queries");
void privacy.purgeExpired("queries", { confirm: true });
// @ts-expect-error Purpose IDs do not name collections.
void privacy.exportData("history");
// @ts-expect-error Collection IDs do not name purposes.
void privacy.consent("queries");
// @ts-expect-error Explicit consent decision required.
void privacy.decide("history", "v1", true);
// @ts-expect-error Confirmation required.
void privacy.deleteData("queries");
// @ts-expect-error Retention must include a deletion hook.
const invalid: Collection = { id: "x", retentionDays: 1, exportData: () => null, deleteData: () => 0 };
