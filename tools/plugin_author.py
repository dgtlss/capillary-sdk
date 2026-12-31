"""Create and validate source plugins. Only plugin test runs plugin code."""
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import tempfile

import cli
import plugin_build
import plugin_spec as spec


def commands(commands):
    parser = commands.add_parser("plugin", help="create, check, test and publish a plugin")
    actions = parser.add_subparsers(required=True)
    for action in (new, check, test, publish, login):
        sub = actions.add_parser(action.__name__, help=action.__doc__)
        sub.set_defaults(plugin_action=action)
        if action == new:
            sub.add_argument("name", help="@scope/name or a name in the local scope")
            sub.add_argument("directory", type=Path, nargs="?", help="new directory (defaults to the plugin name)")
            sub.add_argument("--type", "--kind", dest="kind", choices=("blood", "renderer", "native", "hybrid"),
                             default="hybrid", help="starter type (default: hybrid)")
            sub.add_argument("--repository", help="HTTPS source repository URL")
        elif action == login:
            sub.add_argument("url", nargs="?", help="private HTTPS registry URL (defaults to GitHub via gh)")
        else:
            sub.add_argument("directory", type=Path, nargs="?", default=Path("."))
            if action == publish:
                sub.add_argument("--registry", help="publish to a local registry directory")
                sub.add_argument("--key", type=Path, help="private signing key for the local registry")


def _blood(files, manifest):
    module = manifest["blood"]
    files["src/package.blood"] = f'Package {{ name: "{module}", version: "{manifest["version"]}" }}\n'
    files["src/main.blood"] = f"""namespace {module}

pub fn even(value: i64) -> bool {{
    value % 2 == 0
}}
"""
    files["tests/test.blood"] = f"""namespace {module}

test "even accepts zero and negative integers" {{
    assert even(0)
    assert even(-8)
    assert !even(7)
}}
"""


def _renderer(files, manifest):
    module = manifest.get("blood")
    if module:
        manifest["commands"] = {"even": {"input": "i64", "output": "bool"}}
    imports = 'import { even } from "./bridge.js";\n\n' if module else ""
    expression = "even(value)" if module else "value % 2 === 0"
    files["renderer/index.js"] = imports + f"""export async function isEven(value) {{
  if (!Number.isSafeInteger(value)) throw new RangeError("Expected a safe integer");
  return {expression};
}}
"""
    files["renderer/index.d.ts"] = "export function isEven(value: number): Promise<boolean>;\n"
    mock = f"""
globalThis.capillary = {{
  async invoke(command, value) {{
    assert.equal(command, "{module}.even");
    return value % 2 === 0;
  }}
}};
""" if module else ""
    files["tests/test.mjs"] = f"""import assert from "node:assert/strict";
import {{ isEven }} from "../renderer/index.js";
{mock}
assert.equal(await isEven(-8), true);
assert.equal(await isEven(7), false);
await assert.rejects(isEven(0.5), RangeError);
"""


def _native(files, manifest):
    manifest["native"] = {}
    for platform in manifest["platforms"]:
        path = f"native/{platform}/main.c"
        manifest["native"][platform] = path
        files[path] = r'''#include <stdio.h>
#include <string.h>

int main(void) {
    char input[7];
    size_t size = fread(input, 1, sizeof input, stdin);
    if (ferror(stdin) || size != 6 || memcmp(input, "\"ping\"", 6) != 0) return 1;
    puts("\"pong\"");
    return 0;
}
'''
    files["tests/test.mjs"] = """import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

function run(value) {
  const input = JSON.stringify(value);
  return JSON.parse(execFileSync(process.env.CAPILLARY_PLUGIN_HELPER, [], { input, timeout: 5000 }));
}

assert.equal(run("ping"), "pong");
assert.throws(() => run("invalid"), { status: 1 });
"""


def _starter(name, kind, repository):
    scope, slug = name[1:].split("/")
    native = kind == "native"
    manifest = {
        "schema": 1, "name": name, "version": "1.0.0", "title": slug.replace("-", " ").title(),
        "description": "Reply to a ping with a native helper." if native else "Check whether an integer is even.",
        "license": "MIT", "repository": repository or f"https://github.com/{scope}/{slug}",
        "category": "Utilities", "platforms": ["macos", "windows"] if native else ["macos", "windows", "linux"],
        "sdk": "^" + cli.VERSION, "permissions": ["Process"] if native else [], "dependencies": {},
    }
    files = {}
    settings = "No service settings or window permissions are required."
    if kind in ("blood", "hybrid"):
        module = f"{scope}_{slug}".replace("-", "_")
        # Keep the fully qualified command inside the 64-character window ID limit.
        if len(module + ".even") > 64:
            module = module[:46] + "_" + hashlib.sha256(name.encode()).hexdigest()[:12]
        manifest["blood"] = module
        _blood(files, manifest)
        usage = f"```blood\nlet result = {module}.even(42)\n```"
    if kind in ("renderer", "hybrid"):
        manifest["renderer"] = "renderer/index.js"
        _renderer(files, manifest)
        usage = (f'```js\nimport {{ isEven }} from "./capillary-plugins/{name}/index.js";\n'
                 'console.log(await isEven(42)); // true\n```')
        if kind == "hybrid":
            settings = f'Add `commands: ["{module}.even"]` to the trusted app window in `src/main.blood`.'
    if native:
        _native(files, manifest)
        helper = plugin_build.helper_name(manifest)
        usage = f'```js\nconsole.log(await capillary.process.run("{helper}", "ping")); // pong\n```'
        settings = (f'On macOS and Windows add `"{helper}"` to `services.process` in `capillary.json` '
                    'and grant `permissions: [.Process]` only to the trusted window in `src/main.blood`.')
    files["README.md"] = (f'# {name}\n\n{manifest["description"]}\n\n## Usage\n\n{usage}\n\n'
                          f'## Settings\n\n{settings}\n')
    files["plugin.json"] = json.dumps(manifest, indent=2) + "\n"
    return files


def _write(root, files):
    for path, text in files.items():
        target = root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as output:
            output.write(text.encode("utf-8"))


def new(args):
    """Create a source plugin with a usage example and tests."""
    name = spec.name(args.name if args.name.startswith("@") else "@local/" + args.name)
    directory = args.directory or Path(name.split("/")[1])
    if directory.exists() or cli.linked(directory):
        raise cli.Problem(f"{directory} already exists. Choose a new directory.")
    files = _starter(name, args.kind, args.repository)
    spec.validate(files)
    directory.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory.parent) as tmp:
        folder = Path(tmp) / "plugin"
        _write(folder, files)
        folder.rename(directory)
    print(f"Created {name} in {directory}. Review the repository, license and example before publishing.")
    folder = shlex.quote(str(directory))
    print(f"Run capillary plugin check {folder} and capillary plugin test {folder}.")


def check(args):
    """Validate the manifest, documentation and source files without running code."""
    entry = spec.entry(spec.read(args.directory))
    print(f"Checked {entry['name']}@{entry['version']} ({entry['size']} bytes).")
    print(f"Permissions: {', '.join(entry['permissions']) or 'none'}")
    print(f"SHA-256: {entry['sha256']}")


def test(args):
    """Run trusted author tests in a temporary copy of the plugin."""
    files = spec.read(args.directory)
    manifest = spec.validate(files)
    javascript = "tests/test.mjs" in files
    if not javascript and "blood" not in manifest:
        raise cli.Problem("No tests found. Add tests/test.mjs.")
    with tempfile.TemporaryDirectory(prefix="capillary-plugin-") as tmp:
        work = Path(tmp)
        _write(work, files)
        if "blood" in manifest:
            if "tests/test.blood" in files:
                # Keep author tests out of the source package included in app workspaces.
                _write(work / "src", {"plugin_test.blood": files["tests/test.blood"]})
            (work / "workspace.blood").write_text(
                f'Workspace {{ toolchain: "{cli.BLOOD_VERSION}", members: ["src"] }}\n', encoding="utf-8")
            cli.run(cli.blood(), "test", "--offline", cwd=work)
        if javascript:
            (work / "package.json").write_text('{"type":"module"}\n', encoding="utf-8")
            _write(work / "renderer", plugin_build.bridge(manifest))
            env = os.environ.copy()
            if "native" in manifest:
                _, host_opt = cli.optimization({}, "dev")
                helpers = plugin_build.compile_helpers(cli.run, [(manifest, work)], cli.SYSTEM,
                                                       work / "test-host", host_opt, None)
                env["CAPILLARY_PLUGIN_HELPER"] = str(helpers[manifest["name"]])
            cli.run("node", "tests/test.mjs", cwd=work, env=env)
    print(f"Tests passed for {manifest['name']}.")


def publish(args):
    """Print a public review URL or publish to a local registry."""
    import plugin_registry

    files = spec.read(args.directory)
    if args.registry is None:
        if args.key:
            raise cli.Problem("--key requires --registry DIRECTORY.")
        print(plugin_registry.submit(files))
        return
    if "://" in args.registry:
        raise cli.Problem("Publish to a local registry directory.")
    entry = plugin_registry.publish(Path(args.registry), files, args.key)
    print(f"Published {entry['name']}@{entry['version']} to {args.registry}.")
    print(f"SHA-256: {entry['sha256']}")


def login(args):
    """Sign in to GitHub or a private HTTPS registry."""
    if args.url is not None:
        import plugin_registry

        plugin_registry.login(args.url)
    elif shutil.which("gh"):
        cli.run("gh", "auth", "login", "--hostname", "github.com")
    else:
        raise cli.Problem("Install the GitHub CLI (gh) to sign in to GitHub.")
