function field(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 512 || /[\x00-\x1f\x7f]/u.test(value)) {
    throw new TypeError("Expected a printable name or version.");
  }
  return value;
}

function parts(components) {
  if (!Array.isArray(components) || components.length > 50000) throw new RangeError("Expected up to 50,000 components.");
  const unique = new Set();
  return components.map(({ name, version, type = "library", hashes = [] }) => {
    if (!["library", "framework", "application"].includes(type)) throw new TypeError("Unsupported component type.");
    const item = { type, name: field(name), version: field(version) };
    if (!Array.isArray(hashes) || hashes.length > 1) throw new TypeError("Expected at most one SHA-256 hash.");
    if (hashes.length) {
      const { alg, content } = hashes[0];
      if (alg !== "SHA-256" || typeof content !== "string" || !/^[a-f0-9]{64}$/i.test(content)) {
        throw new TypeError("Invalid SHA-256 hash.");
      }
      item.hashes = [{ alg, content: content.toLowerCase() }];
    }
    const key = JSON.stringify([type, name, version]);
    if (unique.has(key)) throw new TypeError("Duplicate component.");
    unique.add(key);
    return item;
  });
}

export function createBom(application, components) {
  const component = { type: "application", name: field(application.name), version: field(application.version) };
  return { bomFormat: "CycloneDX", specVersion: "1.6", version: 1,
    metadata: { component }, components: parts(components) };
}

export function compare(before, after) {
  function index(bom) {
    if (bom.bomFormat !== "CycloneDX" || bom.specVersion !== "1.6") throw new TypeError("Expected CycloneDX 1.6.");
    return new Map(parts(bom.components).map(row => [JSON.stringify(row), row]));
  }
  const left = index(before), right = index(after);
  const only = (a, b) => Array.from(a).filter(([key]) => !b.has(key)).map(([, row]) => row);
  return { added: only(right, left), removed: only(left, right) };
}
