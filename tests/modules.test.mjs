import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

function source(name) {
  return readFileSync(new URL("../renderer/" + name, import.meta.url), "utf8");
}
const load = name => import("data:text/javascript," + encodeURIComponent(source(name)));
const {cloud} = await load("cloud.js");
const {scope, router} = await load("application.js");

test("one service per scope, reverse disposal and cycle checks", () => {
  const log = [];
  const services = scope({
    data: () => ({dispose: () => log.push("data")}),
    view: get => ({data:get("data"),dispose: () => log.push("view")}),
    bad: get => get("recursive"), recursive: get => get("bad"),
  });
  assert.throws(() => services.get("bad"), /Circular/);
  assert.equal(services.get("view").data, services.get("data"));
  services.dispose();
  services.dispose();
  assert.deepEqual(log, ["view","data"]);
  assert.throws(() => services.get("data"), /closed/);
  assert.equal(source("application.js"), readFileSync(new URL("../examples/pulse/web/application.js",import.meta.url),"utf8"));
});

test("routes reject unknown destinations, handle history and clean up", () => {
  const host = new EventTarget(), log = [];
  host.location = {set hash(key) {this.value="#" + key;}, get hash() {return this.value ?? "";}};
  const route = key => () => { log.push(key); return () => log.push("-"+key); };
  const routes = router({home:route("a"), edit:route("b")}, "home", host);
  assert.throws(() => routes.navigate("https://invalid"));
  routes.navigate("edit");
  host.location.hash="unknown";
  host.dispatchEvent(new Event("hashchange"));
  routes.dispose();
  assert.deepEqual(log, ["a","-a","b","-b","a","-a"]);
});

test("Cloud validates scoped settings and sends a minimal adoption record after consent", async () => {
  const app = {id:"dev.test.sample",version:"1.0.0",platform:"macos"};
  const calls = [], store = new Map();
  const doc = {appId:app.id,revision:1,flags:{fast:true},config:{count:25}};
  const api = {app,store,updates:{channel:"beta"},http:{request:async (url,options) => {
    calls.push([url,options]);
    if (url.endsWith("/adoption")) return {status:204};
    if (url.endsWith("/validate")) return {status:200,body:'{"active":true}'};
    return {status:200,body:JSON.stringify(doc)};
  }}};
  assert.throws(() => cloud("http://example.org",api));
  const client = cloud("https://example.org",api);
  assert.equal(await client.adoption({consent:false}), false);
  assert.equal(calls.length,0);
  await Promise.all([client.adoption({consent:true}),client.adoption({consent:true})]);
  assert.equal(await client.adoption({consent:true}),false);
  assert.equal(calls.length,1);
  assert.equal(calls[0][1].contentType, "application/json");
  assert.deepEqual(JSON.parse(calls[0][1].body),{appId:app.id,version:app.version,platform:app.platform,channel:"beta"});
  assert.equal((await client.configuration()).flags.fast,true);
  doc.flags.fast = "true";
  await assert.rejects(client.configuration(), /value/);
  doc.appId = "other";
  await assert.rejects(client.configuration(), /revision/);
  assert.equal(await client.license("validate","sample","fixture"),true);
});
