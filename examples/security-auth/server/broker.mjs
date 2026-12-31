// Single-process example. Replace all in-memory tables with transactional
// storage and apply rate limits before exposing these endpoints to users.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import * as oidc from "openid-client";
import * as webauthn from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { authorizationCode } from "../../../registry/community/capillary/oauth/1.0.0/renderer/provider.js";
import { ceremony } from "../../../registry/community/capillary/passkeys/1.0.0/renderer/provider.js";

export const host = "login.example.com";
const origin = "https://" + host;
const callback = origin + "/desktop/callback";
const scheme = "com.example.desktop";
const random = () => randomBytes(32).toString("base64url");
const scripts = new Map([
  ["/rp.js", readFileSync(new URL("./rp.js", import.meta.url), "utf8")],
  ["/webauthn.js", readFileSync(new URL("../../../registry/community/capillary/passkeys/1.0.0/renderer/webauthn.js", import.meta.url), "utf8")],
]);
const cookieName = "__Host-desktop";
const page = body => new Response('<!doctype html><meta charset="utf-8"><title>Desktop sign-in</title>' + body,
  { headers: { "Content-Type": "text/html; charset=utf-8" } });

function check(condition) {
  if (!condition) throw new Error("Request rejected");
}

export function broker(config) {
  const pending = new Map(), sessions = new Map(), accounts = new Map(), credentials = new Map();
  function take(key, stage) {
    const flow = pending.get(key);
    check(flow?.stage === stage && flow.expires > Date.now());
    pending.delete(key);
    return flow;
  }
  function save(flow, stage) {
    check(flow.expires > Date.now());
    const key = random();
    flow.stage = stage;
    pending.set(key, flow);
    return key;
  }
  function browser(flow, stage, response) {
    const id = save(flow, stage);
    response.headers.set("Set-Cookie", cookieName + "=" + id + "; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=300");
    return response;
  }
  function complete(flow) {
    check(flow.account);
    flow.expires = Math.min(flow.expires, Date.now() + 60000);
    const code = save(flow, "exchange");
    const url = scheme + ":/desktop/" + flow.action + "?state=" + flow.state + "&code=" + code;
    if (flow.action !== "oauth") return Response.json({ url });
    return page('<p>Only continue if you requested this sign-in on this computer.</p><a href="' + url.replace("&", "&amp;") + '">Return to the desktop app</a>');
  }
  async function passkeyPage(flow) {
    flow.ceremony = await ceremony(webauthn, host, flow.account);
    return browser(flow, "passkey", page(
      '<p>Continue only for your own desktop app.</p><button disabled>Continue</button><p role="alert"></p><script type="module" src="/rp.js"></script>'));
  }
  async function route(request) {
    const { pathname, search } = new URL(request.url);
    check(request.url.startsWith(origin + "/"));
    for (const table of [pending, sessions]) {
      for (const [key, entry] of table) if (entry.expires <= Date.now()) table.delete(key);
    }

    if (request.method === "POST") {
      check(request.headers.get("content-type")?.split(";")[0] === "application/json" && !search);
      if (pathname === "/desktop/start") {
        const { action } = await request.json();
        check(["oauth", "register", "authenticate"].includes(action));
        const state = random(), proof = random();
        const ticket = save({ action, state, proof, expires: Date.now() + 300000 }, "open");
        return Response.json({ ticket, state, proof });
      }
      if (pathname === "/desktop/exchange") {
        const { action, state, proof, code } = await request.json();
        const flow = take(code, "exchange");
        check(flow.action === action && flow.state === state && flow.proof === proof);
        const session = random();
        sessions.set(session, { account: flow.account, expires: Date.now() + 900000 });
        return Response.json({ session });
      }
      if (pathname === "/desktop/me") {
        const { session } = await request.json();
        const record = sessions.get(session);
        check(record);
        return Response.json({ name: record.account.name });
      }
    }

    const cookie = request.headers.get("cookie")?.split(/; */).find(c => c.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
    if (request.method === "GET") {
      if (scripts.has(pathname)) return new Response(scripts.get(pathname), { headers: { "Content-Type": "text/javascript" } });
      const open = /^\/desktop\/open\/([A-Za-z0-9_-]{43})$/.exec(pathname);
      if (open && !search) {
        const flow = take(open[1], "open");
        if (flow.action === "authenticate") return passkeyPage(flow);
        flow.grant = await authorizationCode(oidc, config, callback, { reauthenticate: flow.action === "register" });
        return browser(flow, "callback", new Response(null, { status: 303, headers: { Location: flow.grant.url } }));
      }
      if (pathname === "/desktop/callback") {
        const flow = take(cookie, "callback");
        const { issuer, subject } = await flow.grant.finish(request.url);
        delete flow.grant;
        const id = JSON.stringify([issuer, subject]);
        if (!accounts.has(id)) {
          const handle = randomBytes(32);
          accounts.set(id, { id: handle, name: "Account " + handle.toString("hex").slice(0, 12), credentials: [] });
        }
        flow.account = accounts.get(id);
        return flow.action === "register" ? passkeyPage(flow) : complete(flow);
      }
      if (pathname === "/desktop/options") {
        const flow = pending.get(cookie);
        check(flow?.stage === "passkey");
        return Response.json({ action: flow.action, options: flow.ceremony.options });
      }
    }
    if (request.method === "POST" && pathname === "/desktop/verify") {
      check(request.headers.get("origin") === origin);
      const flow = take(cookie, "passkey");
      const response = await request.json();
      const data = decodeClientDataJSON(response.response.clientDataJSON);
      check(!data.crossOrigin && !data.topOrigin);
      if (flow.action === "register") {
        const credential = await flow.ceremony.verify(response);
        check(flow.expires > Date.now() && !credentials.has(credential.id));
        const account = flow.account;
        credentials.set(credential.id, { account, userHandle: account.id.toString("base64url"), credential });
        account.credentials.push(credential);
      } else {
        const stored = credentials.get(response.id);
        check(stored);
        const previous = stored.credential;
        const updated = await flow.ceremony.verify(response, stored);
        check(flow.expires > Date.now() && stored.credential === previous);
        stored.credential = updated;
        flow.account = stored.account;
      }
      delete flow.ceremony;
      return complete(flow);
    }
    return new Response(null, { status: 404 });
  }
  return async request => {
    let response;
    try { response = await route(request); }
    catch { response = new Response("Sign-in failed. Start again in the desktop app.", { status: 400 }); }
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    return response;
  };
}
