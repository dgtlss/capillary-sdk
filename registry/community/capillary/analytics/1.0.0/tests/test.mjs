import assert from "node:assert/strict";
import { createAnalytics } from "../renderer/index.js";

const events = ["opened", "saved"];
const analytics = createAnalytics(events);
events.push("extra");
assert.equal(analytics.enabled, false);
assert.equal(analytics.track("opened"), false);
assert.deepEqual(analytics.snapshot(), { opened: 0, saved: 0 });
analytics.optIn();
assert.equal(analytics.track("extra"), false);
assert.equal(analytics.track("constructor"), false);
assert.equal(analytics.track("saved"), true);
analytics.optIn();
analytics.track("saved");
analytics.snapshot().saved = 90;
assert.deepEqual(analytics.snapshot(), { opened: 0, saved: 2 });
analytics.reset();
assert.equal(analytics.enabled, true);
assert.equal(analytics.snapshot().saved, 0);
analytics.track("opened");
analytics.optOut();
assert.equal(analytics.enabled, false);
assert.equal(analytics.track("opened"), false);
analytics.optIn();
assert.deepEqual(analytics.snapshot(), { opened: 0, saved: 0 });
for (const invalid of [[], ["ok", "ok"], ["user@example.com"], ["a".repeat(65)], [42],
    Array.from({ length: 129 }, (_, i) => "event" + i)]) {
    assert.throws(() => createAnalytics(invalid));
}
