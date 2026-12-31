// Leave room for base64 expansion, the envelope and bridge framing under 1 MiB.
const limit = 720 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const pending = new Map();

function segment(value) {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_-]{0,62}$/.test(value))
    throw new TypeError("Invalid vault namespace or record ID");
  return value;
}

// Serialize all handles in this module, plus cooperating renderers sharing a lock manager.
function exclusive(path, action) {
  const run = () => globalThis.navigator?.locks
    ? navigator.locks.request("capillary:" + path, action)
    : action();
  const promise = (pending.get(path) ?? Promise.resolve()).then(run, run);
  pending.set(path, promise);
  return promise.finally(() => {
    if (pending.get(path) === promise) pending.delete(path);
  });
}

function base64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

function decode(text, min, max = min) {
  if (typeof text !== "string" || text.length > 4 * Math.ceil(max / 3))
    throw new Error("Invalid vault encoding");
  const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0));
  if (bytes.length < min || bytes.length > max || base64(bytes) !== text)
    throw new Error("Invalid vault encoding");
  return bytes;
}

async function importKey(raw, usage) {
  try {
    return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [usage]);
  } finally {
    raw.fill(0);
  }
}

function algorithm(path, kid, kind, iv) {
  const additionalData = encoder.encode(JSON.stringify([1, path, kid, kind]));
  return { name: "AES-GCM", iv, additionalData, tagLength: 128 };
}

export class VaultCleanupError extends Error {
  constructor(credential) {
    super("Vault file change committed but previous key removal failed");
    this.name = "VaultCleanupError";
    this.credential = credential;
  }
}

export function vault(namespace, desktop = capillary) {
  const prefix = "vault/ns-" + segment(namespace) + "/record-";
  const { fs, secure } = desktop;
  if (!globalThis.crypto?.subtle || typeof crypto.getRandomValues !== "function")
    throw new Error("Vault requires Web Crypto with AES-GCM");

  function record(id, action) {
    const path = prefix + segment(id) + ".json";
    const credential = kid => "vault." + namespace + "." + id + "." + kid;

    async function load() {
      const text = await fs.read(path);
      if (text === null) return;
      let fields;
      try { fields = JSON.parse(text); }
      catch { throw new Error("Invalid vault envelope"); }
      if (!Array.isArray(fields) || fields.length !== 5 || JSON.stringify(fields) !== text)
        throw new Error("Invalid vault envelope");
      const [version, kid, kind, nonce, data] = fields;
      if (version !== 1 || typeof kid !== "string" || !/^[a-f0-9]{32}$/.test(kid) ||
          (kind !== "json" && kind !== "bytes")) throw new Error("Unsupported vault envelope");
      const iv = decode(nonce, 12);
      const ciphertext = decode(data, 16, limit + 16);
      const name = credential(kid);
      const secret = await secure.get(name);
      if (secret === null) throw new Error("Missing vault key");
      const key = await importKey(decode(secret, 32), "decrypt");
      const plain = await crypto.subtle.decrypt(algorithm(path, kid, kind, iv), key, ciphertext);
      return { name, kind, bytes: new Uint8Array(plain) };
    }

    async function retire(old) {
      if (!old) return;
      try { await secure.remove(old.name); }
      catch { throw new VaultCleanupError(old.name); }
    }

    async function save(old, kind, bytes) {
      // Never overwrite a key. A failed bridge response can still mean the file was replaced.
      const random = n => crypto.getRandomValues(new Uint8Array(n));
      const kid = Array.from(random(16), b => b.toString(16).padStart(2, "0")).join("");
      const name = credential(kid);
      if (await secure.get(name) !== null) throw new Error("Vault key ID already in use");
      const iv = random(12);
      const raw = random(32);
      const secret = base64(raw);
      const key = await importKey(raw, "encrypt");
      const encrypted = await crypto.subtle.encrypt(algorithm(path, kid, kind, iv), key, bytes);
      const text = JSON.stringify([1, kid, kind, base64(iv), base64(new Uint8Array(encrypted))]);
      await secure.set(name, secret);
      if (await secure.get(name) !== secret) throw new Error("Vault key storage check failed");
      await fs.write(path, text);
      await retire(old);
    }

    // Authenticate the old record even when replacing or removing it.
    return exclusive(path, async () => {
      const old = await load();
      return action({
        old,
        save: (kind, bytes) => save(old, kind, bytes),
        async remove() {
          await fs.remove(path);
          await retire(old);
        },
      });
    });
  }

  function write(id, kind, bytes) {
    if (bytes.length > limit) throw new RangeError("Vault record exceeds 720 KiB");
    return record(id, ({ save }) => save(kind, bytes));
  }

  return Object.freeze({
    async get(id) {
      return record(id, ({ old }) => {
        if (!old) return;
        if (old.kind !== "json") throw new TypeError("Expected a JSON record");
        return JSON.parse(decoder.decode(old.bytes));
      });
    },
    async getBytes(id) {
      return record(id, ({ old }) => {
        if (!old) return;
        if (old.kind !== "bytes") throw new TypeError("Expected a byte record");
        return old.bytes;
      });
    },
    async set(id, value) {
      const text = JSON.stringify(value);
      if (text === undefined) throw new TypeError("Expected a JSON document");
      return write(id, "json", encoder.encode(text));
    },
    async setBytes(id, bytes) {
      if (!(bytes instanceof Uint8Array)) throw new TypeError("Expected Uint8Array");
      if (bytes.length > limit) throw new RangeError("Vault record exceeds 720 KiB");
      return write(id, "bytes", new Uint8Array(bytes));
    },
    async rotate(id) {
      return record(id, async ({ old, save }) => {
        if (!old) return false;
        await save(old.kind, old.bytes);
        return true;
      });
    },
    async remove(id) {
      return record(id, async ({ old, remove }) => {
        if (!old) return false;
        await remove();
        return true;
      });
    },
  });
}
