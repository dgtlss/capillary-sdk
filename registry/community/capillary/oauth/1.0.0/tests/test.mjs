import assert from "node:assert/strict";
import { oauth } from "../renderer/index.js";
import { authorizationCode } from "../renderer/provider.js";

const options = { host: "login.example.com", scheme: "com.example.desktop" };
const [state, proof, ticket, code, session] = [..."stuvw"].map(c => c.repeat(43));
const valid = options.scheme + ":/desktop/oauth?state=" + state + "&code=" + code;
let opened, listener, reply = { session }, calls = [];
const desktop = {
  http: { async request(url, request) {
    assert.equal(request.method, "POST");
    assert.equal(request.contentType, "application/json");
    calls.push([url, JSON.parse(request.body)]);
    return { status: 200, body: JSON.stringify(url.endsWith("/start") ? { state, proof, ticket } : reply) };
  } },
  process: { async run(name, params) {
    assert.equal(name, "auth-browser");
    assert.deepEqual(params, { host: options.host, ticket });
    opened();
    return true;
  } },
  on(event, handler) {
    assert.equal(event, "auth.return");
    listener = handler;
    return () => { listener = null; };
  },
};
for (const host of ["bad@host.com", "UPPER.com", "localhost", "a.b:123", "host.example/path", "127.0.0.1"])
  assert.throws(() => oauth({ ...options, host }, desktop), TypeError);
for (const scheme of ["https", "file", "my:scheme", "not/a.scheme", "a..b"])
  assert.throws(() => oauth({ ...options, scheme }, desktop), TypeError);
const client = oauth(options, desktop);
opened = () => {
  for (const value of [null, { session }, valid.replace(state, proof), valid.replace("/oauth", "/register"),
    valid.replace(":/", "://"), valid.replace("desktop/oauth", "x/../desktop/oauth"),
    valid.replace("com.", "org."), valid + "&code=duplicate", valid + "#", valid + "\n", valid.slice(0, -1)])
    listener(value);
};
const abort = new AbortController();
const pending = client.signIn(abort.signal);
await assert.rejects(client.signIn(), /already/);
await new Promise(resolve => setImmediate(resolve));
assert.equal(calls.length, 1);
abort.abort();
await assert.rejects(pending, /cancelled/);
assert.equal(listener, null);
await assert.rejects(client.signIn(abort.signal), /cancelled/);
calls = [];
opened = () => { listener(valid); listener(valid); };
assert.equal(await client.signIn(), session);
assert.equal(listener, null);
assert.deepEqual(calls, [
  ["https://login.example.com/desktop/start", { action: "oauth" }],
  ["https://login.example.com/desktop/exchange", { action: "oauth", state, proof, code }],
]);
for (reply of [{ session: "bad" }, { identity: "trust-me" }, null])
  await assert.rejects(client.signIn(), { message: "Authentication failed" });
opened = () => { throw new Error("private"); };
await assert.rejects(client.signIn(), { message: "Authentication failed" });
assert.equal(listener, null);
desktop.http.request = async () => ({ status: 302, body: JSON.stringify({ state, proof, ticket }) });
await assert.rejects(client.signIn(), /failed/);

// Offline openid-client contract. The server adapter must demand signature,
// nonce, state and verifier checks and return only the verified identity.
const callback = "https://login.example.com/desktop/callback";
const config = { serverMetadata: () => ({ issuer: "https://issuer.example" }) };
let signatureChecks = false, exchanges = 0;
const provider = {
  enableNonRepudiationChecks(c) { assert.equal(c, config); signatureChecks = true; },
  randomPKCECodeVerifier: () => proof, randomState: () => state, randomNonce: () => ticket,
  calculatePKCECodeChallenge(verifier) { assert.equal(verifier, proof); return "challenge"; },
  buildAuthorizationUrl(c, params) {
    assert.equal(c, config);
    assert.deepEqual(params, { response_type: "code", scope: "openid", redirect_uri: callback,
      code_challenge: "challenge", code_challenge_method: "S256", state, nonce: ticket });
    return new URL("https://issuer.example/authorize");
  },
  authorizationCodeGrant(c, url, checks) {
    exchanges++;
    assert.equal(signatureChecks, true);
    assert.equal(c, config);
    assert.equal(url.searchParams.get("code"), code);
    assert.deepEqual(checks, { expectedNonce: ticket, expectedState: state, pkceCodeVerifier: proof, idTokenExpected: true });
    return { access_token: "private", claims: () => ({ iss: config.serverMetadata().issuer, sub: "user", nonce: ticket }) };
  },
};
const redirect = callback + "?code=" + code + "&state=" + state;
const grant = await authorizationCode(provider, config, callback);
assert.deepEqual(await grant.finish(redirect), { issuer: config.serverMetadata().issuer, subject: "user" });
await assert.rejects(grant.finish(redirect), /Inactive/);
for (const bad of [redirect.replace(state, proof), redirect + "&code=x", redirect + "&state=x", redirect + "#",
  redirect + "&error=denied", redirect.replace("login", "evil")]) {
  const attempt = await authorizationCode(provider, config, callback);
  await assert.rejects(attempt.finish(bad), /rejected/);
}
assert.equal(exchanges, 1);
provider.authorizationCodeGrant = () => { throw new Error("private provider error"); };
await assert.rejects((await authorizationCode(provider, config, callback)).finish(redirect), { message: "Authorization rejected" });
