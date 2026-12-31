import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { credential } from "../renderer/webauthn.js";
import { ceremony } from "../renderer/provider.js";

// The CLI stages a single plugin. Substitute only the shared bridge module.
const moduleURL = source => "data:text/javascript," + encodeURIComponent(source);
const flow = moduleURL("export const browserFlow = (options, desktop) => (action, signal) => desktop.run(options, action, signal)");
const source = readFileSync(new URL("../renderer/index.js", import.meta.url), "utf8");
const { passkeys } = await import(moduleURL(source.replace("../oauth/flow.js", flow)));
const rpID = "login.example.com", origin = "https://" + rpID;
const settings = { host: rpID, scheme: "com.example.desktop" };
const signal = new AbortController().signal;
const keys = passkeys(settings, { run: async (...args) => args });
assert.deepEqual(await keys.register(signal), [settings, "register", signal]);
assert.deepEqual(await keys.authenticate(signal), [settings, "authenticate", signal]);

const account = { name: "Account", id: new Uint8Array(32), credentials: [] };
const record = { id: "credential", counter: 1, publicKey: new Uint8Array([1]) };
const stored = { userHandle: "owner", credential: record };
const evidence = { id: record.id, response: { userHandle: stored.userHandle } };
function check(args) {
  assert.equal(args.expectedChallenge, "challenge");
  assert.equal(args.expectedRPID, rpID);
  assert.equal(args.expectedOrigin, origin);
  assert.equal(args.requireUserVerification, true);
  assert.equal(args.response, evidence);
}
const server = {
  generateRegistrationOptions({ rpID, authenticatorSelection, userID }) {
    assert.equal(userID, account.id);
    return { challenge: "challenge", rp: { id: rpID }, authenticatorSelection };
  },
  generateAuthenticationOptions({ rpID, userVerification }) {
    return { challenge: "challenge", rpId: rpID, userVerification };
  },
  verifyRegistrationResponse(args) {
    check(args);
    assert.equal(args.requireUserPresence, true);
    return { verified: true, registrationInfo: { userVerified: true, credential: record } };
  },
  verifyAuthenticationResponse(args) {
    check(args);
    assert.equal(args.credential, record);
    return { verified: true, authenticationInfo: { userVerified: true, newCounter: 2 } };
  },
};
const creation = await ceremony(server, rpID, account);
const request = await ceremony(server, rpID);
assert.equal(await creation.verify(evidence), record);
await assert.rejects(creation.verify(evidence), /Inactive/);
assert.deepEqual(await request.verify(evidence, stored), { ...record, counter: 2 });
await assert.rejects(request.verify(evidence, stored), /Inactive/);
await assert.rejects((await ceremony(server, rpID)).verify(evidence, { ...stored, userHandle: "other" }), /rejected/);
server.verifyAuthenticationResponse = () => ({ verified: false });
await assert.rejects((await ceremony(server, rpID)).verify(evidence, stored), /rejected/);
server.verifyRegistrationResponse = () => ({ verified: false });
await assert.rejects((await ceremony(server, rpID, account)).verify(evidence), /rejected/);

const result = { type: "public-key", toJSON: () => evidence };
const calls = [];
Object.assign(globalThis, {
  location: new URL(origin), isSecureContext: true, self: globalThis, top: globalThis,
  PublicKeyCredential: {
    parseCreationOptionsFromJSON(value) { assert.equal(value, creation.options); return "created"; },
    parseRequestOptionsFromJSON(value) { assert.equal(value, request.options); return "requested"; },
  },
});
Object.defineProperty(globalThis, "navigator", { value: { credentials: {
  create: async args => { calls.push(args); return result; },
  get: async args => { calls.push(args); return result; },
} }, configurable: true });
assert.equal(await credential(rpID, "register", creation.options), evidence);
assert.equal(await credential(rpID, "authenticate", request.options), evidence);
for (const url of ["https://capillary.invalid", "capillary://app", "https://login.example.com:8443", "https://other.example.com"]) {
  globalThis.location = new URL(url);
  await assert.rejects(credential(rpID, "register", creation.options), /top-level/);
}
globalThis.location = new URL("https://capillary.invalid");
await assert.rejects(credential("capillary.invalid", "register", creation.options), /top-level/);
globalThis.location = new URL(origin);
await assert.rejects(credential(rpID, "authenticate", { ...request.options, userVerification: "preferred" }), /policy/);
await assert.rejects(credential(rpID, "register", { ...creation.options, rp: { id: "example.com" } }), /policy/);
globalThis.top = {};
await assert.rejects(credential(rpID, "register", creation.options), /top-level/);
assert.deepEqual(calls, [{ publicKey: "created" }, { publicKey: "requested" }]);
