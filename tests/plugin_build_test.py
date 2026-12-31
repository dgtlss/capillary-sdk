"""Build from an offline lock. Set CAPILLARY_PLUGIN_SMOKE=1 for a real webview."""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import plugin_build
import plugin_registry
import typescript


def package(name, **fields):
    return dict(schema=1, name="@demo/" + name, version="1.0.0", title=name, description="Test plugin",
                license="MIT", repository="https://example.org/plugin", category="Utilities",
                platforms=["macos", "windows", "linux"], sdk="^1.2.0", permissions=[], dependencies={}) | fields


def sources(manifest, blood=None):
    files = {"plugin.json": json.dumps(manifest), "README.md": "# Plugin\n\n## Usage\n\nExample.\n\n## Settings\n\nNone."}
    if blood:
        module = manifest["blood"]
        files.update({"src/package.blood": f'Package {{ name: "{module}", version: "1.0.0" }}\n',
                      "src/main.blood": f'namespace {module}\n\n{blood}\n'})
    return files


class PluginBuildTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.project = self.root / "Sample"
        self.registry = self.root / "registry"
        shutil.copytree(cli.DEFAULT, self.project, ignore=shutil.ignore_patterns(".capillary"))
        self.main = self.project / "src/main.blood"
        self.web = self.project / "web"
        self.main.write_text(self.main.read_text().replace(
            'commands: ["read"', 'commands: ["numbers.double", "numbers.echo", "numbers.scale", "numbers.toggle", "read"'
        ).replace('        }]', '        }, capillary.Window { id: "guest", title: "Guest", visible: false }]'))
        plugin_registry.publish(self.registry, sources(package("base", blood="base_math"),
                                                       "pub fn twice(n: i64) -> i64 { n * 2 }"))
        self.manifest = package("numbers", blood="numbers", dependencies={"@demo/base": "^1.0.0"},
                                renderer="renderer/index.js", commands={
                                    name: {"input": kind, "output": kind}
                                    for name, kind in (("double", "i64"), ("echo", "str"), ("scale", "f64"), ("toggle", "bool"))
                                })
        files = sources(self.manifest, """pub fn double(n: i64) -> i64 { base_math.twice(n) }
pub fn echo(text: str) -> str { text.clone() }
pub fn scale(n: f64) -> f64 { n * 2.0 }
pub fn toggle(b: bool) -> bool { !b }""")
        files["renderer/index.js"] = 'export * from "./bridge.js";\n'
        files["renderer/index.d.ts"] = files["renderer/index.js"]
        files["renderer/sub/info.json"] = '{"title":"café"}'
        plugin_registry.publish(self.registry, files)
        self.add("@demo/numbers")
        self.config = cli.config_for(self.project)

    def add(self, name):
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cli.main(["add", name, str(self.project), "--registry", str(self.registry), "--trust"]), 0)

    def test_offline_transitive_workspace_and_window_types(self):
        shutil.rmtree(self.registry)
        with self.main.open("a", encoding="utf-8") as source:
            source.write('\ntest "app can call an installed package" { assert numbers.double(7) == 14 }\n')
        original = (self.project / "src/package.blood").read_bytes()
        with cli.locked(self.project) as output:
            work = cli.stage_sources(self.project, output, self.config)
            self.assertIn('Dep { name: "base_math" }', (work / "plugin1/package.blood").read_text())
            self.assertIn('Dep { name: "numbers" }', (work / "app/package.blood").read_text())
            cli.run(cli.blood(), "check", "--offline", cwd=work)
            spec = cli.declarations(work)
        self.assertEqual((self.project / "src/package.blood").read_bytes(), original)
        self.assertEqual(spec["windows"][1]["commands"], [])
        self.assertNotIn("services", self.config)
        types = typescript.generate(self.project, "main")
        self.assertIn('"numbers.double"(payload: number): number;', types)
        self.assertIn('"numbers.toggle"(payload: boolean): boolean;', types)
        self.assertNotIn("numbers.", typescript.generate(self.project, "guest"))

    def test_duplicate_dependency_and_comment(self):
        path = self.project / "src/package.blood"
        path.write_text('// deps: [Dep { name: "numbers" }]\n' + path.read_text())
        plugin_build.add_dependencies(path, ["numbers", "capillary"])
        actual = path.read_text().splitlines()[1]
        self.assertEqual(actual.count('"numbers"'), 1)
        self.assertEqual(actual.count('"capillary"'), 1)

    def test_atomic_web_refresh_and_measured_bytes(self):
        packages = plugin_build.installed(self.project, self.config)
        live = self.root / "live"
        spec = {"windows": [{"page": "index.html"}]}
        for i in range(2):
            (self.web / "edit.js").write_text(str(i))
            cli.refresh(self.web, live, spec, self.config, packages)
            self.assertEqual((live / "edit.js").read_text(), str(i))
        relative = "capillary-plugins/@demo/numbers"
        dest = live / relative
        self.assertFalse((self.web / relative).exists())
        self.assertEqual({p.relative_to(dest).as_posix() for p in dest.rglob("*") if p.is_file()},
                         {"bridge.js", "bridge.d.ts", "index.js", "index.d.ts", "sub/info.json"})
        self.assertIn("double(value: number): Promise<number>", (dest / "bridge.d.ts").read_text())
        self.assertIn('invoke("numbers.echo", value)', (dest / "bridge.js").read_text())
        with contextlib.redirect_stdout(io.StringIO()) as out:
            plugin_build.report(packages, live, {})
        size = sum(p.stat().st_size for p in dest.rglob("*") if p.is_file())
        self.assertIn(f"{size:,} web", out.getvalue())
        self.assertIn("linked size not isolated", out.getvalue())
        (self.web / relative).mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "overwrite"):
            cli.refresh(self.web, live, spec, self.config, packages)
        self.assertTrue((dest / "bridge.js").is_file())

    @unittest.skipUnless(shutil.which("node"), "requires Node.js")
    def test_command_only_module_and_export_name(self):
        manifest = package("window", blood="window_tools",
                           commands={"globalThis": {"input": "i64", "output": "bool"}})
        plugin_build.stage_web(self.web, [(manifest, self.root)], cli.copy_tree)
        dest = self.web / "capillary-plugins/@demo/window"
        self.assertEqual({p.name for p in dest.iterdir()}, {"bridge.js", "bridge.d.ts"})
        (self.web / "package.json").write_text('{"type":"module"}')
        cli.run("node", "--input-type=module", "-e", """
            import { globalThis as call } from "./capillary-plugins/@demo/window/bridge.js";
            globalThis.capillary = { async invoke(name, n) { return name === "window_tools.globalThis" && n === 7; } };
            if (!await call(7)) throw Error("Incorrect plugin dispatch");
        """, cwd=self.web)

    def test_modified_source_and_dispatch_conflicts_abort(self):
        for extra in ({"scalarReads": {"numbers.double": {"field": "count", "type": "i64"}}},
                      {"engines": ["numbers"]}, {"renderer": "native"}):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                plugin_build.installed(self.project, {**self.config, **extra})
        (self.project / "capillary_plugins/demo/numbers/src/main.blood").write_text("modified")
        with self.assertRaisesRegex(ValueError, "Modified"):
            plugin_build.installed(self.project, self.config)

    def test_helper_target_selection_and_collision(self):
        manifest = package("ping-a", native={s: f"native/{s}/main.c" for s in ("macos", "windows")})
        run = Mock()
        exe = self.root / "Sample.exe"
        packages = [(manifest, self.root)]
        helpers = plugin_build.compile_helpers(run, packages, "windows", exe, "/O1", None)
        self.assertEqual(helpers["@demo/ping-a"], self.root / "demo_ping-a.exe")
        self.assertIn(self.root / "native/windows/main.c", run.call_args.args)
        self.assertIn(f"/Fe:{self.root / 'demo_ping-a.exe'}", run.call_args.args)
        run.reset_mock()
        with self.assertRaisesRegex(ValueError, "Process"):
            plugin_build.compile_helpers(run, packages, "linux", exe, "-Os", None)
        with self.assertRaisesRegex(ValueError, "conflict"):
            plugin_build.compile_helpers(run, packages, "macos", self.root / "Demo_Ping-A", "-Os", None)
        run.assert_not_called()
        with patch.object(plugin_build.signing, "sign_mac") as sign:
            plugin_build.compile_helpers(run, packages, "macos", exe, "-Os", "identity")
            self.assertIn(self.root / "native/macos/main.c", run.call_args_list[0].args)
            sign.assert_called_once_with(run, self.root / "demo_ping-a", "identity")

    @unittest.skipUnless(os.getenv("CAPILLARY_PLUGIN_SMOKE") == "1" and cli.SYSTEM in ("macos", "windows"),
                         "requires a desktop and the Process service")
    def test_webview_dispatch_and_real_helper(self):
        native = {s: f"native/{s}/main.c" for s in ("macos", "windows")}
        files = sources(package("ping", platforms=list(native), permissions=["Process"], native=native))
        for path in native.values():
            files[path] = '#include <stdio.h>\nint main(void) { int c; while ((c = getchar()) != EOF) putchar(c); return 0; }\n'
        plugin_registry.publish(self.registry, files)
        self.add("@demo/ping")
        config = cli.config_for(self.project)
        self.assertNotIn("services", config)
        config["services"] = {"process": ["demo_ping"]}
        (self.project / "capillary.json").write_text(json.dumps(config))
        self.main.write_text(self.main.read_text().replace("commands:", "permissions: [.Process], commands:"))
        script = self.root / "smoke.js"
        script.write_text("""
const api = await import(new URL("./capillary-plugins/@demo/numbers/index.js", location.href));
const ping = () => capillary.process.run("demo_ping", "ping");
const batch = () => capillary.batch([["numbers.double", 5], ["read"]]);
async function rejects(call, code) {
    const result = await call().then(() => null, error => error.code);
    if (result !== code) throw Error("Expected " + code + ", got " + result);
}
if (capillary.window.id === "guest") {
    for (const call of [() => api.double(2), batch, ping]) await rejects(call, "forbidden");
} else {
    const actual = [await api.double(4), await api.toggle(false), await api.echo("hi"), await api.scale(1.5),
                    await ping(), ...(await batch()).map(item => item.value)];
    if (JSON.stringify(actual) !== JSON.stringify([8, true, "hi", 3, "ping", 10, 0])) throw Error(JSON.stringify(actual));
    await rejects(() => api.double("4"), "invalid_argument");
}
return {passed: true};
""")
        for window in ("main", "guest"):
            self.assertEqual(cli.main(["smoke", str(self.project), "--script", str(script), "--window", window]), 0)
