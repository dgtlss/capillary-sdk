"use strict";

const vscode = require("vscode");
const path = require("node:path");
const fs = require("node:fs/promises");
const manifest = require("./package.json");

async function project() {
  const folders = vscode.workspace.workspaceFolders || [];
  const projects = [];
  for (const folder of folders) {
    try {
      const stat = await fs.stat(path.join(folder.uri.fsPath, "capillary.json"));
      if (stat.isFile()) projects.push(folder);
    } catch { /* Other workspace roots can be unrelated projects. */ }
  }
  if (!projects.length) {
    vscode.window.showWarningMessage("Open a project folder containing capillary.json.");
    return;
  }
  if (projects.length === 1) return projects[0];
  const pick = await vscode.window.showQuickPick(
    projects.map(folder => ({ label: folder.name, description: folder.uri.fsPath, folder })),
    { placeHolder: "Choose a Capillary project" });
  return pick?.folder;
}

async function run(verb) {
  if (!vscode.workspace.isTrusted) return;
  if (verb === "docs") {
    return vscode.env.openExternal(vscode.Uri.parse("https://usecapillary.com/docs#guide-developer-tools"));
  }
  const folder = await project();
  if (!folder) return;
  const configured = vscode.workspace.getConfiguration("capillary").get("executable");
  if (configured && !path.isAbsolute(configured)) {
    vscode.window.showErrorMessage("Set capillary.executable to an absolute path or leave it empty.");
    return;
  }
  const executable = configured || (process.platform === "win32" ? "capillary.cmd" : "capillary");
  // Windows uses a batch launcher. Pass fixed arguments separately, never a shell command string.
  const Execution = process.platform === "win32" ? vscode.ShellExecution : vscode.ProcessExecution;
  const execution = new Execution(executable, verb === "studio" ? [verb, "."] : [verb], { cwd: folder.uri.fsPath });
  const task = new vscode.Task({ type: "capillary", verb }, folder, verb, "Capillary", execution);
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated };
  await vscode.tasks.executeTask(task);
}

async function provideCompletionItems(document, position) {
  const line = document.lineAt(position.line).text.slice(0, position.character);
  const call = /\bcapillary\.(invoke|on|once)\(\s*["']([\w.-]*)$/.exec(line);
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder || !call) return;
  let source;
  try {
    source = await fs.readFile(path.join(folder.uri.fsPath, "capillary.generated.d.ts"), "utf8");
  } catch { return; }
  const type = call[1] === "invoke" ? "CapillaryCommands" : "CapillaryEvents";
  const body = source.split("interface " + type + " {")[1]?.split("\n  }")[0];
  if (!body) return;
  const range = new vscode.Range(position.translate(0, -call[2].length), position);
  return [...body.matchAll(/^\s*"([\w.-]+)"([^\n]*)/gm)].map(([, name, detail]) => {
    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
    item.detail = name + detail;
    item.range = range;
    return item;
  });
}

exports.activate = context => {
  for (const { command } of manifest.contributes.commands) {
    context.subscriptions.push(vscode.commands.registerCommand(command, () => run(command.split(".")[1])));
  }
  const languages = ["javascript", "typescript", "javascriptreact", "typescriptreact"];
  context.subscriptions.push(vscode.languages.registerCompletionItemProvider(
    languages, { provideCompletionItems }, '"', "'", "."));
};
