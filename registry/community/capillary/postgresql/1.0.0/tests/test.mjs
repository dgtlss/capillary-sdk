import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const manifest = JSON.parse(read("plugin.json"));
assert.equal(manifest.dependencies["@capillary/database"], "1.0.0");
const config = JSON.parse(read("README.md").replaceAll("\r\n", "\n").split("```json\n")[1].split("```")[0]);
assert.equal(config.driver, "postgres");
assert.equal(config.statements.echo.sql, "SELECT $1::text AS message");

// The plugin test runner copies one package in isolation. Supply a fixture
// at the dependency's build path and verify both exports keep their identity.
const moduleURL = source => "data:text/javascript," + encodeURIComponent(source);
const client = moduleURL("export function run() {} export function batch() {}");
const source = read("renderer/index.js").replace("../database/index.js", client);
const adapter = await import(moduleURL(source));
const shared = await import(client);
assert.equal(adapter.run, shared.run);
assert.equal(adapter.batch, shared.batch);
