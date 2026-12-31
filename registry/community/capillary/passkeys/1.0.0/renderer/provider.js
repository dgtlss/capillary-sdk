// Server-only adapter for @simplewebauthn/server v13. The caller binds the
// ceremony to a browser session and consumes it before processing a response.
export async function ceremony(server, rpID, account) {
  const options = account
    ? await server.generateRegistrationOptions({
        rpID, rpName: rpID, userName: account.name, userID: account.id,
        excludeCredentials: account.credentials.map(({ id }) => ({ id })),
        attestationType: "none",
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      })
    : await server.generateAuthenticationOptions({ rpID, userVerification: "required" });
  const checks = {
    expectedChallenge: options.challenge, expectedOrigin: "https://" + rpID,
    expectedRPID: rpID, requireUserVerification: true,
  };
  const deadline = Date.now() + 120000;
  let used = false;
  return {
    options,
    async verify(response, stored) {
      if (used || Date.now() >= deadline) throw new Error("Inactive ceremony");
      used = true;
      if (account) {
        const result = await server.verifyRegistrationResponse({ ...checks, response, requireUserPresence: true });
        if (result.verified && result.registrationInfo.userVerified && Date.now() < deadline)
          return result.registrationInfo.credential;
      } else if (stored && response.id === stored.credential.id &&
                 response.response?.userHandle === stored.userHandle) {
        const result = await server.verifyAuthenticationResponse({ ...checks, response, credential: stored.credential });
        if (result.verified && result.authenticationInfo.userVerified && Date.now() < deadline)
          return { ...stored.credential, counter: result.authenticationInfo.newCounter };
      }
      throw new Error("Credential rejected");
    },
  };
}
