import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import * as oidc from "openid-client";
import { broker, host } from "./broker.mjs";

const { ISSUER, CLIENT_ID, CLIENT_SECRET, TLS_KEY, TLS_CERT } = process.env;
const issuer = new URL(ISSUER);
if (issuer.protocol !== "https:" || !CLIENT_ID || !CLIENT_SECRET) throw new Error("Set OIDC server configuration");
const config = await oidc.discovery(issuer, CLIENT_ID, CLIENT_SECRET);
if (config.serverMetadata().issuer !== ISSUER) throw new Error("Unexpected issuer");
const handle = broker(config);

createServer({ key: readFileSync(TLS_KEY), cert: readFileSync(TLS_CERT) }, async (req, res) => {
  try {
    if (req.headers.host !== host || !req.url.startsWith("/desktop/") && !["/rp.js", "/webauthn.js"].includes(req.url))
      throw new Error();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 131072) throw new Error();
      chunks.push(chunk);
    }
    const request = new Request("https://" + host + req.url, {
      method: req.method, headers: req.headers, body: bytes ? Buffer.concat(chunks) : undefined,
    });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(400).end();
  }
}).listen(8443, "127.0.0.1");
