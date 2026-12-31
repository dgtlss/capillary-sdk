import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const extension = new URL("../vscode/extension.js", import.meta.url);
const require = createRequire(extension);
const manifest = require("./package.json");

async function activate(t) {
  const root = await mkdtemp(path.join(tmpdir(), "project with spaces "));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "capillary.json"), "{}");
  const folder = { uri: { fsPath: root } };
  const commands = new Map(), tasks = [];
  class Execution {
    constructor(executable, args, options) { Object.assign(this, { executable, args, ...options }); }
  }
  let provider;
  const vscode = {
    workspace: { workspaceFolders: [folder], isTrusted: true, getWorkspaceFolder: () => folder,
      getConfiguration: () => ({ get: () => "" }) },
    commands: { registerCommand: (name, fn) => commands.set(name, fn) },
    languages: { registerCompletionItemProvider: (_, value) => { provider = value; } },
    tasks: { executeTask: task => tasks.push(task) },
    TaskRevealKind: {}, TaskPanelKind: {}, CompletionItemKind: {},
    CompletionItem: class { constructor(label) { this.label = label; } },
    Range: class { constructor(start, end) { Object.assign(this, { start, end }); } },
    Task: class { constructor(_type, _folder, _verb, _source, execution) { this.execution = execution; } },
    ProcessExecution: Execution, ShellExecution: Execution,
  };
  const api = {};
  vm.runInNewContext(readFileSync(extension, "utf8"), {
    process, exports: api, require: name => name === "vscode" ? vscode : require(name),
  });
  api.activate({ subscriptions: [] });
  return { vscode, tasks, commands, root, provider };
}

test("the extension runs only user-selected tasks in a trusted project", async t => {
  const { vscode, tasks, commands, root } = await activate(t);
  assert.equal(tasks.length, 0);
  assert.equal(commands.size, manifest.contributes.commands.length);
  vscode.workspace.isTrusted = false;
  await commands.get("capillary.types")();
  assert.equal(tasks.length, 0);
  vscode.workspace.isTrusted = true;
  await commands.get("capillary.types")();
  assert.equal(tasks[0].execution.cwd, root);
  assert.deepEqual([...tasks[0].execution.args], ["types"]);
});

test("completion uses generated command or event signatures and replaces the dotted prefix", async t => {
  const { provider, root } = await activate(t);
  function complete(text) {
    return provider.provideCompletionItems({ lineAt: () => ({ text }) },
      { character: text.length, translate: (_, delta) => text.length + delta });
  }
  assert.equal(await complete('capillary.invoke("'), undefined);
  await writeFile(path.join(root, "capillary.generated.d.ts"), `declare global {
  interface CapillaryCommands {
    "note.edit"(payload: string): number;
  }
  interface CapillaryEvents {
    "changed": number;
  }
}`);
  const [command] = await complete('capillary.invoke("note.');
  assert.equal(command.label, "note.edit");
  assert.equal(command.range.start, 'capillary.invoke("'.length);
  assert.match(command.detail, /payload: string/);
  assert.equal((await complete("capillary.once('"))[0].label, "changed");
  assert.equal(await complete("other.invoke('"), undefined);
});

test("Studio targets the selected root and help opens the public guide without a task", async t => {
  const { vscode, tasks, commands, root } = await activate(t);
  await commands.get("capillary.studio")();
  assert.deepEqual([...tasks[0].execution.args], ["studio", "."]);
  assert.equal(tasks[0].execution.cwd, root);
  vscode.Uri = { parse: url => new URL(url) };
  vscode.env = { openExternal: url => url.href };
  assert.equal(await commands.get("capillary.docs")(), "https://usecapillary.com/docs#guide-developer-tools");
  assert.equal(tasks.length, 1);
});
