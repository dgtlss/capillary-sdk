import assert from "node:assert/strict";
import { HTTPError, jsonClient } from "../renderer/index.js";

const requests = [];
let response = { status: 200, body: '{"id":3}' };
const desktop = { http: {
  async request(url, options) {
    requests.push([url, options]);
    return response;
  },
} };
for (const value of ["", "https://host", "bad.test@host", "host:8443", "Example", "a..b", "127.1", "-host"])
  assert.throws(() => jsonClient(value, desktop), TypeError);
const api = jsonClient("api.example.com", desktop);
for (const path of ["https://other.test", "//other.test", "/\\other.test", "/a\nb", "relative", "/a#b"])
  await assert.rejects(api.get(path), TypeError);
await assert.rejects(api.post("/items", undefined), TypeError);
assert.equal(requests.length, 0);

assert.deepEqual(await api.get("/items?q=café"), { id: 3 });
assert.deepEqual(requests.pop(), ["https://api.example.com/items?q=caf%C3%A9", { method: "GET" }]);
response = { status: 204, body: "" };
assert.equal(await api.post("/items", { name: "blue" }), undefined);
assert.deepEqual(requests.pop(), ["https://api.example.com/items", {
  method: "POST", contentType: "application/json", body: '{"name":"blue"}',
}]);
for (const status of [301, 404, 500]) {
  response = { status, body: "private" };
  await assert.rejects(api.get("/"), error =>
    error instanceof HTTPError && error.status === status && error.message === "HTTP " + status);
}
response = { status: 200, body: "private" };
await assert.rejects(api.get("/"), { name: "SyntaxError", message: "Expected a JSON response" });
