"""Generate real renderer contracts and check them independently of app builds."""
import argparse
import contextlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import typescript


class TypeTests(unittest.TestCase):
    def test_shared_state_types_from_publications(self):
        display = typescript.generate(cli.TEMPLATES["pulse"], "display")
        self.assertIn('interface CapillaryStates', display)
        self.assertIn('"topic": string;', display)
        self.assertNotIn('"topic.set"', display)
        self.compile(display, """
            capillary.state("topic").live().current?.trim();
            capillary.signal("votes").value?.count.toFixed();
            // @ts-expect-error the display cannot bind a write
            capillary.signal("votes", {increment: null});
            // @ts-expect-error the display has no commands
            capillary.reader(["topic.read"]);
        """)
        self.compile(typescript.generate(cli.TEMPLATES["pulse"], "main"), """
            const votes = capillary.signal("votes", {
                increment: current => ({...current, count: current.count + 1}),
            });
            const count: Promise<number> = votes.increment();
            // @ts-expect-error increment does not take a payload
            votes.increment(5);
        """)

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()

    def run_types(self, *args):
        parser = argparse.ArgumentParser()
        typescript.commands(parser.add_subparsers())
        options = parser.parse_args(["types", str(self.root), *args])
        with contextlib.redirect_stdout(io.StringIO()) as stdout:
            options.types_action(options)
        return stdout.getvalue()

    def compile(self, generated, code):
        compiler = shutil.which("tsc")
        if compiler:
            (self.root / typescript.OUTPUT).write_text(generated, encoding="utf-8")
            (self.root / "test.ts").write_text(code, encoding="utf-8")
            subprocess.run([compiler, "--strict", "--noEmit", "--target", "ES2022", "--module", "esnext",
                            cli.ROOT / "renderer/capillary.d.ts", typescript.OUTPUT, "test.ts"],
                           cwd=self.root, check=True)

    def test_counter_uses_real_grants_and_generates_no_cache_in_project(self):
        shutil.copytree(cli.DEFAULT, self.root, ignore=shutil.ignore_patterns(".capillary"), dirs_exist_ok=True)
        before = set(self.root.iterdir())
        text = self.run_types("--stdout")
        self.assertEqual(before, set(self.root.iterdir()))
        self.assertIn('"change"(payload: number): number;', text)
        self.assertIn('"read"(): number;', text)
        self.assertIn('"changed": number;', text)
        with self.assertRaisesRegex(cli.Problem, "stale"):
            self.run_types("--check")
        self.run_types()
        self.assertEqual(self.run_types("--check"), typescript.OUTPUT + " is current.\n")
        path = self.root / typescript.OUTPUT
        self.assertEqual(path.read_text(), text)
        path.write_text("handwritten")
        with self.assertRaisesRegex(cli.Problem, "hand-written"):
            self.run_types()
        self.assertEqual(path.read_text(), "handwritten")
        self.compile(text, """
            capillary.invoke("change", 1).then(count => count.toFixed());
            capillary.reader(["read"])("read").then(count => count.toFixed());
            // @ts-expect-error no shared state keys granted
            capillary.state("count").live();
            capillary.once("changed", count => count.toFixed());
            // @ts-expect-error unknown command
            capillary.invoke("resetAll");
            // @ts-expect-error required payload
            capillary.invoke("change");
            // @ts-expect-error wrong payload
            capillary.invoke("change", "one");
            // @ts-expect-error no payload
            capillary.invoke("read", true);
            // @ts-expect-error unknown event
            capillary.on("changes", () => {});
        """)

    def test_scalar_reads_follow_the_window_grant_and_manifest_type(self):
        shutil.copytree(cli.TEMPLATES["pulse"], self.root, ignore=shutil.ignore_patterns(".capillary"), dirs_exist_ok=True)
        source = self.root / "src/main.blood"
        code = source.read_text(encoding="utf-8")
        code = code.replace('topic: str = "Planning"', 'topic: str = "Planning", done: bool = false, items: Vec<str> = []')
        code = code.replace('commands: [', 'commands: ["done", "itemCount", ')
        source.write_text(code, encoding="utf-8")
        manifest = self.root / "capillary.json"
        config = json.loads(manifest.read_text(encoding="utf-8"))
        config["scalarReads"] = {"done": {"field": "done", "type": "bool"},
                                 "itemCount": {"field": "items", "type": "length"}}
        manifest.write_text(json.dumps(config), encoding="utf-8")
        self.compile(typescript.generate(self.root, "main"), """
            const read = capillary.reader(["done", "itemCount"]);
            const done: Promise<boolean> = read("done");
            const count: Promise<number> = read("itemCount");
            // @ts-expect-error scalar reads take no payload
            read("itemCount", 1);
        """)
        display = typescript.generate(self.root, "display")
        self.assertNotIn('"done"', display)
        self.assertNotIn('"itemCount"', display)

    def test_local_packages_and_namespaced_results(self):
        text = typescript.generate(cli.TEMPLATES["pace"])
        self.assertIn('"measure"(payload: Blood_Draft): Blood_reading$Estimate;', text)
        self.assertIn('"seconds": number;', text)
        self.assertIn('"copyTime": boolean;', text)
        self.compile(text, """
            capillary.invoke("measure", {text: "a", wpm: 120}).then(x => x.words.toFixed());
            // @ts-expect-error missing wpm
            capillary.invoke("measure", {text: "x"});
        """)

    def test_helpers_nested_arrays_and_grants(self):
        project = cli.TEMPLATES["ink"]
        text = typescript.generate(project)
        self.assertIn('"library.save"(payload: string): Blood_Proposal;', text)
        self.assertIn('"library.delete"(payload: number): Blood_Proposal;', text)
        self.assertIn('"library.load"(payload: Array<Blood_Palette>): Blood_Snapshot;', text)
        self.assertIn('"contrast.changed": Blood_Report;', text)
        self.compile(text, """
            capillary.invoke("palette.edit", {index: 2, colour: "#123456"})
                .then(x => x.saved[0].colours[0].toUpperCase());
            // @ts-expect-error wrong nested type
            capillary.invoke("library.load", [{name: "a", colours: [42]}]);
        """)
        filtered = typescript.generate(project, "contrast")
        self.assertNotIn('"palette.read"', filtered)
        self.assertIn('"contrast.read"', filtered)
        with self.assertRaisesRegex(cli.Problem, "Unknown window"):
            typescript.generate(project, "ghost")

    def test_annotations_and_unknown_types(self):
        model = typescript.Contracts()
        model.read('''namespace app
            // @command remote.lookup Key -> Vec<Item>
            // @event live Option<Item>
            pub struct Key { id: str }
            pub struct Item { count: i32, flags: Vec<bool> }
            pub fn handle(r: capillary.Request) -> capillary.Reply {
                // capillary.ok("hidden")
                let message = "capillary.ok(true) }"
                capillary.ok(unresolved())
            }''')
        output = model.render(["remote.lookup", "other"])
        self.assertIn('"remote.lookup"(payload: Blood_Key): Array<Blood_Item>;', output)
        self.assertIn('"live": Blood_Item | null;', output)
        self.assertIn('"flags": Array<boolean>;', output)
        self.assertIn('"other"(): unknown;', output)

    def test_empty_grants_disable_dynamic_invocation(self):
        self.compile(typescript.Contracts().render([]), """
            // @ts-expect-error no granted application commands
            capillary.invoke("not-granted");
            capillary.window.close();
        """)

    def test_link_is_never_followed(self):
        outside = self.root / "human.d.ts"
        outside.write_text("keep")
        try:
            (self.root / typescript.OUTPUT).symlink_to(outside)
        except OSError:
            self.skipTest("symlinks unavailable")
        with patch.object(typescript, "generate", return_value="generated"):
            with self.assertRaisesRegex(cli.Problem, "link"):
                self.run_types()
        self.assertEqual(outside.read_text(), "keep")


if __name__ == "__main__":
    unittest.main()
