import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = name => readFileSync(new URL("../renderer/" + name, import.meta.url), "utf8");
const installer = source("bridge.js").replace("/* CAP_PRESENCE */", source("presence.js"));

function install(powerEvents, postMessage) {
  const page = {};
  vm.runInNewContext(installer, page)({ window: "main", app: { desktop: { powerEvents } }, transport: { postMessage } });
  return page;
}

test("presence uses native command names and accepts only a Boolean success", async () => {
  const calls = [];
  let value = true;
  const { capillary: { presence } } = install(false, message => {
    calls.push(message);
    return JSON.stringify({ ok: true, value });
  });
  assert.equal(await presence.available(), true);
  assert.equal(await presence.verify("Show notes"), true);
  await assert.rejects(presence.verify({ toJSON: () => "Show notes" }), { code: "invalid_argument" });
  assert.deepEqual(calls, ["cap.presence.available\nnull", 'cap.presence.verify\n"Show notes"']);
  for (value of [false, "true", 1, null, undefined, { verified: true }]) {
    assert.equal(await presence.available(), false);
    assert.equal(await presence.verify("Show notes"), false);
  }
  assert.throws(() => presence.onPowerChange(() => {}), { code: "unavailable" });
});

test("presence propagates denied permission and power subscriptions are removable", async () => {
  const page = install(true, () => '{"ok":false,"error":{"code":"forbidden","message":"Denied"}}');
  const { presence } = page.capillary;
  await assert.rejects(presence.verify("Show notes"), { code: "forbidden" });
  await assert.rejects(presence.available(), { code: "forbidden" });
  const seen = [];
  const off = presence.onPowerChange(event => seen.push(event));
  page.__capillaryDeliver("cap.presence.power", '"suspend"');
  page.__capillaryDeliver("cap.presence.power", '"resume"');
  off();
  page.__capillaryDeliver("cap.presence.power", '"suspend"');
  assert.deepEqual(seen, ["suspend", "resume"]);
});
