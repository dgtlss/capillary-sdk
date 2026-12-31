# Software bill of materials

Create and compare CycloneDX 1.6 inventories locally on macOS, Windows or Linux. No window permissions are needed.

## Usage

Run `capillary sbom --output app.cdx.json` at build time to inventory verified Capillary plugin sources, the SDK and supported npm locks. Review the file before sharing dependency details. Use this renderer plugin when a user needs to compare inventories or export a separate list of application components.

```js
import { createBom, compare } from "./capillary-plugins/@capillary/sbom/index.js";
const app = { name: "Notes", version: "1.0.0" };
const original = createBom(app, []);
const next = createBom(app, [{ name: "notes-format", version: "1.1.0" }]);
console.log(compare(original, next).added);
```

The comparison uses component type, name, version and an optional SHA-256. A version or hash change appears as a removal and an addition. It ignores metadata, licences and edges. Use the Capillary subset of CycloneDX, up to 50,000 distinct application, framework or library entries. The plugin does not inspect the filesystem, authenticate inputs or detect vulnerabilities.

## Tests

Run `node tests/test.mjs` with Node 24 or newer in this directory.
