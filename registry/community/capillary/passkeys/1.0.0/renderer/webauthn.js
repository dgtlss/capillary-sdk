// Serve this file from your HTTPS RP. The returned credential is untrusted
// evidence for the server, never an application session or an identity.
export async function credential(rpID, action, options) {
  if (typeof rpID !== "string" || rpID === "capillary.invalid" || globalThis.capillary || !globalThis.isSecureContext ||
      location.origin !== "https://" + rpID || location.hostname !== rpID || self !== top)
    throw new Error("Expected the top-level HTTPS relying party");
  const create = action === "register";
  if (create ? options?.rp?.id !== rpID || options.authenticatorSelection?.userVerification !== "required" ||
      options.authenticatorSelection?.residentKey !== "required" :
      action !== "authenticate" || options?.rpId !== rpID || options.userVerification !== "required")
    throw new Error("Unexpected relying party or credential policy");
  const api = globalThis.PublicKeyCredential;
  const parse = create ? api?.parseCreationOptionsFromJSON : api?.parseRequestOptionsFromJSON;
  if (!parse || !navigator.credentials) throw new Error("WebAuthn JSON support required");
  const publicKey = parse.call(api, options);
  const result = create ? await navigator.credentials.create({ publicKey })
                        : await navigator.credentials.get({ publicKey });
  if (result?.type !== "public-key" || typeof result.toJSON !== "function")
    throw new Error("Missing public key credential");
  return result.toJSON();
}
