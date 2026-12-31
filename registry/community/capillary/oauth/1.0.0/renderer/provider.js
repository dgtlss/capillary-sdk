// Server-side only. Supply the openid-client v6 module and a trusted,
// discovered Configuration. Never send this closure or its secrets to a page.
export async function authorizationCode(client, config, redirectURI, { reauthenticate = false } = {}) {
  const callback = new URL(redirectURI);
  if (callback.protocol !== "https:" || callback.username || callback.password ||
      redirectURI.includes("?") || redirectURI.includes("#") || callback.href !== redirectURI)
    throw new TypeError("Expected an exact HTTPS callback");
  client.enableNonRepudiationChecks(config);
  const pkceCodeVerifier = client.randomPKCECodeVerifier();
  const expectedState = client.randomState();
  const expectedNonce = client.randomNonce();
  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: redirectURI, response_type: "code", scope: "openid",
    code_challenge_method: "S256",
    code_challenge: await client.calculatePKCECodeChallenge(pkceCodeVerifier),
    state: expectedState, nonce: expectedNonce,
    ...(reauthenticate ? { prompt: "login", max_age: "0" } : {}),
  });
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid provider endpoint");
  const deadline = Date.now() + 300000;
  let used = false;
  return {
    url: url.href,
    async finish(returnURL) {
      if (used || Date.now() >= deadline) throw new Error("Inactive authorization");
      used = true;
      try {
        const current = new URL(returnURL);
        const query = current.searchParams;
        if (!returnURL.startsWith(redirectURI + "?") || returnURL.includes("#") ||
            query.has("error") || query.getAll("state").length !== 1 || query.get("state") !== expectedState ||
            query.getAll("code").length !== 1 || !query.get("code")) throw new Error();
        const tokens = await client.authorizationCodeGrant(config, current, {
          pkceCodeVerifier, expectedState, expectedNonce, idTokenExpected: true,
          ...(reauthenticate ? { maxAge: 300 } : {}),
        });
        const claims = tokens.claims();
        if (!claims || claims.iss !== config.serverMetadata().issuer || typeof claims.sub !== "string" ||
            !claims.sub || claims.nonce !== expectedNonce || Date.now() >= deadline) throw new Error();
        return { issuer: claims.iss, subject: claims.sub };
      } catch {
        throw new Error("Authorization rejected");
      }
    },
  };
}
