import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const source = readFileSync(new URL("../renderer/cloud.js", import.meta.url), "utf8");
const {cloud} = await import("data:text/javascript," + encodeURIComponent(source));

function fixture(platform = "macos", status = 204) {
  const calls = [];
  const app = {id:"dev.capillary.ink", platform, version:"2.0.0"};
  const client = cloud("https://cloud.example.org", {app, updates:{}, http:{
    async request(url, options) {
      calls.push({url, options});
      return {status};
    },
  }});
  return {client, calls};
}

const event = {date:"2024-02-29", version:"1.0.0", cause:"EXC_BAD_ACCESS"};

test("crashes require explicit consent before reading or sending events", async () => {
  const {calls, client} = fixture();
  const events = [{get date() {throw new Error("read before consent");}}];
  for (const consent of [undefined, false, "true", 1])
    assert.equal(await client.crashes(events, {consent}), false);
  assert.equal(await client.crashes(events), false);
  assert.equal(calls.length, 0);
});

test("crash submission copies only date, platform cause and optional version", async () => {
  const {calls, client} = fixture();
  const privateEvent = {...event, stack:"local", path:"private", toJSON:() => ({secret:true})};
  await client.crashes([privateEvent, {date:event.date, cause:"unknown"}], {consent:true});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://cloud.example.org/v1/crashes");
  const {method, contentType, body} = calls[0].options;
  assert.equal(method, "POST");
  assert.equal(contentType, "application/json");
  assert.deepEqual(JSON.parse(body), {appId:"dev.capillary.ink", platform:"macos",
    crashes:[event, {date:event.date, cause:"unknown"}]});
});

test("invalid batches fail locally and rejected reports never retry", async () => {
  const {calls, client} = fixture();
  for (const events of [[], Array(101).fill(event), Array(1), [null], [event, {...event, date:"2025-02-29"}],
      [{...event, cause:"access violation"}], [{...event, cause:"/private/path"}], [{...event, version:"dev"}]]) {
    await assert.rejects(client.crashes(events, {consent:true}), TypeError);
  }
  assert.equal(calls.length, 0);
  const disabled = fixture("windows", 404);
  await assert.rejects(disabled.client.crashes([{...event, cause:"access violation"}], {consent:true}), /404/);
  assert.equal(disabled.calls.length, 1);
  assert.equal(await fixture("linux").client.crashes([{...event, cause:"SIGSEGV"}], {consent:true}), true);
});
