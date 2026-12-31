// All provider and browser traffic stays in memory. Each run uses fresh test keys.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as oidc from "openid-client";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { broker, host } from "./broker.mjs";
import { oauth } from "../../../registry/community/capillary/oauth/1.0.0/renderer/index.js";

const base = "https://" + host;
const issuer = "https://issuer.example";
const clientID = "desktop-client";
const keys = await generateKeyPair("RS256");
const wrongKeys = await generateKeyPair("RS256");
const jwk = await exportJWK(keys.publicKey);
const config = new oidc.Configuration({
  issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token",
  jwks_uri: issuer + "/keys", id_token_signing_alg_values_supported: ["RS256"],
}, clientID, "fixture");
let params, mode;
config[oidc.customFetch] = async (url, init) => {
  if (url === issuer + "/keys") return Response.json({ keys: [{ ...jwk, kid: "test", alg: "RS256" }] });
  assert.equal(url, issuer + "/token");
  const form = new URLSearchParams(init.body);
  assert.equal(form.get("grant_type"), "authorization_code");
  assert.equal(form.get("redirect_uri"), base + "/desktop/callback");
  assert.equal(await oidc.calculatePKCECodeChallenge(form.get("code_verifier")), params.get("code_challenge"));
  const id_token = await new SignJWT({
    nonce: mode === "nonce" ? "mismatch" : params.get("nonce"), auth_time: Math.floor(Date.now() / 1000),
  }).setProtectedHeader({ alg: "RS256", kid: "test" }).setSubject("user")
    .setAudience(mode === "aud" ? "another" : clientID).setIssuer(mode === "iss" ? "https://other.invalid" : issuer)
    .setIssuedAt().setExpirationTime(mode === "exp" ? 0 : "5 minutes")
    .sign(mode === "signature" ? wrongKeys.privateKey : keys.privateKey);
  return Response.json({ access_token: "provider-token", token_type: "Bearer", id_token });
};
const handle = broker(config);
const get = (path, cookie = "") => handle(new Request(base + path, { headers: { cookie } }));
const post = (path, payload, cookie = "", origin = base) => handle(new Request(base + path, {
  method: "POST", headers: { "Content-Type": "application/json", cookie, origin }, body: JSON.stringify(payload),
}));
const cookieOf = response => response.headers.get("Set-Cookie").split(";")[0];
async function begin(action) {
  const { ticket, state, proof } = await (await post("/desktop/start", { action })).json();
  const path = "/desktop/open/" + ticket;
  const response = await get(path);
  assert.equal((await get(path)).status, 400);
  return { response, state, proof };
}
async function authorize(action, fault = "") {
  mode = fault;
  const { response, state, proof } = await begin(action);
  assert.equal(response.status, 303);
  const url = new URL(response.headers.get("location"));
  assert.equal(url.origin, issuer);
  params = url.searchParams;
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.equal(params.get("response_type"), "code");
  assert.ok(params.get("nonce") && params.get("state") !== state);
  assert.equal(url.href.includes(proof), false);
  if (action === "register") assert.equal(params.get("prompt"), "login");
  const path = "/desktop/callback?code=provider-code&state=" + (fault === "state" ? "wrong" : params.get("state"));
  assert.equal((await get(path)).status, 400);
  const callback = await get(path, cookieOf(response));
  assert.equal((await get(path, cookieOf(response))).status, 400);
  return { callback, state, proof };
}
test("verified OIDC grant, one-use app code and server session", async () => {
  for (const fault of ["state", "signature", "nonce", "aud", "iss", "exp"]) {
    assert.equal((await authorize("oauth", fault)).callback.status, 400, fault);
  }
  for (const invalidProof of [false, true]) {
    const { callback, state, proof } = await authorize("oauth");
    assert.equal(callback.status, 200);
    const html = await callback.text();
    assert.ok(!html.includes("provider-token") && !html.includes(proof));
    const link = new URL(html.match(/href="([^"]+)"/)[1].replace("&amp;", "&"));
    assert.equal(link.searchParams.get("state"), state);
    const payload = { action: "oauth", state, proof: invalidProof ? "wrong" : proof, code: link.searchParams.get("code") };
    const result = await post("/desktop/exchange", payload);
    assert.equal(result.status, invalidProof ? 400 : 200);
    assert.equal((await post("/desktop/exchange", { ...payload, proof })).status, 400);
    if (!invalidProof) {
      const { session } = await result.json();
      assert.match(session, /^[A-Za-z0-9_-]{43}$/);
      assert.equal((await post("/desktop/me", { session })).status, 200);
    }
  }
});
test("RP issues scoped challenges and rejects bogus credentials and cross-origin requests", async () => {
  const { callback } = await authorize("register");
  const { response } = await begin("authenticate");
  const challenges = new Set();
  for (const page of [callback, response]) {
    assert.equal(page.status, 200);
    const cookie = cookieOf(page);
    const { action, options } = await (await get("/desktop/options", cookie)).json();
    assert.equal(options.rp?.id ?? options.rpId, host);
    challenges.add(options.challenge);
    if (action === "register") assert.equal(options.authenticatorSelection.residentKey, "required");
    else assert.equal(options.userVerification, "required");
    const bogus = { type: "public-key", id: "bogus", response: { clientDataJSON: "e30" } };
    assert.equal((await post("/desktop/verify", bogus, cookie, "https://elsewhere.invalid")).status, 400);
    assert.equal((await get("/desktop/options", cookie)).status, 200);
    assert.equal((await post("/desktop/verify", bogus, cookie)).status, 400);
    assert.equal((await get("/desktop/options", cookie)).status, 400);
  }
  assert.equal(challenges.size, 2);
});

test("desktop bridge completes a signed grant through the broker", async () => {
  let deliver;
  mode = "";
  const desktop = {
    on(name, listener) {
      assert.equal(name, "auth.return");
      deliver = listener;
      return () => { deliver = null; };
    },
    http: { async request(url, { method, contentType, body }) {
      const response = await handle(new Request(url, { method, headers: { "Content-Type": contentType }, body }));
      return { status: response.status, body: await response.text() };
    } },
    process: { async run(name, args) {
      assert.equal(name, "auth-browser");
      assert.equal(args.host, host);
      const browser = await get("/desktop/open/" + args.ticket);
      params = new URL(browser.headers.get("location")).searchParams;
      const page = await get("/desktop/callback?code=fixture&state=" + params.get("state"), cookieOf(browser));
      const html = await page.text();
      const url = html.match(/href="([^"]+)"/)[1].replace("&amp;", "&");
      deliver(url);
      return true;
    } },
  };
  const client = oauth({ host, scheme: "com.example.desktop" }, desktop);
  const session = await client.signIn(AbortSignal.timeout(3000));
  assert.equal(deliver, null);
  assert.equal((await post("/desktop/me", { session })).status, 200);
});
